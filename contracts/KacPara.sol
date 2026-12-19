// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title Kaç Para? - gizli tahmin + Hollanda usulü açık artırma
/// @notice Oyuncular satış fiyatını gizlice tahmin eder. Sonra fiyat her blokta düşer,
///         ilk alan ürünü kapar. Satış fiyatına en yakın üç tahmin ödülü paylaşır.
///         Alıcının parası, ürünü teslim aldığını onaylayana kadar burada kilitli bekler.
/// @dev Süreler blokla ölçülür. Denetlenmemiş hackathon prototipidir.
contract KacPara {
    enum Phase { None, Guess, Ready, Auction, Expired, Reveal, RevealOver, Done, Unsold }
    enum Delivery { None, Waiting, Disputed, Paid, Refunded }

    struct Round {
        address seller;
        uint64 createdBlock;
        uint64 guessEnd;      // bu bloktan itibaren tahmin kapalı
        uint64 auctionStart;  // fiyatın düşmeye başladığı blok
        uint64 auctionEnd;    // bu blok dahil satın alınabilir
        uint64 revealEnd;     // bu blok dahil tahmin açılabilir
        uint32 revealBlocks;
        uint32 commitCount;
        uint32 revealCount;
        bool buyerCommitted;
        bool closed;
        uint128 startPrice;
        uint128 floorPrice;
        uint128 dropPerBlock;
        uint128 prize;
        uint128 salePrice;
        address buyer;
        uint256 weightedSum;
        uint256 weightTotal;
        string item;
        bytes32 listing;      // satıcının imzaladığı ilan
        uint64 deliverEnd;    // bu bloktan sonra itiraz yoksa para satıcıya geçer
        Delivery delivery;
    }

    struct Entry { bytes32 hash; uint64 commitBlock; bool revealed; uint128 guess; }
    struct Best { address player; uint64 commitBlock; uint128 guess; uint128 diff; }
    struct Sale { address buyer; uint128 price; }
    struct Stats { uint32 rounds; uint64 totalErrorBps; }

    uint256 public constant FEE_BPS = 250;
    uint256 public constant MARKET_WINDOW = 9;
    uint64 public constant READY_BLOCKS = 10;
    uint64 public constant FLOOR_HOLD_BLOCKS = 15;
    uint64 public constant DELIVERY_BLOCKS = 6000; // Monad'da yaklaşık 30 dakika

    address public immutable host;
    uint256 public roundCount;

    mapping(uint256 => Round) private rounds;
    mapping(uint256 => mapping(address => Entry)) public entries;
    mapping(uint256 => Best[3]) private best;
    mapping(bytes32 => Sale[]) private sales;
    mapping(address => Stats) public stats;
    mapping(address => uint256) public credit;
    mapping(bytes32 => bool) public listingUsed;

    event RoundCreated(uint256 indexed id, string item, uint256 startPrice, uint256 prize);
    event Committed(uint256 indexed id, address indexed player, bytes32 hash);
    event Sold(uint256 indexed id, address indexed buyer, uint256 price);
    event Revealed(uint256 indexed id, address indexed player, uint256 guess, uint256 diff);
    event PrizePaid(uint256 indexed id, address indexed player, uint256 place, uint256 amount);
    event Settled(uint256 indexed id, uint256 salePrice, uint256 crowdPrice);
    event Unsold(uint256 indexed id);
    event DeliveryChanged(uint256 indexed id, Delivery state);

    error NotHost();
    error BadRound();
    error WrongPhase();
    error BadTicket();
    error AlreadyCommitted();
    error NotAllowed();
    error PriceNotMet();
    error BadReveal();
    error NothingToWithdraw();
    error BadAmount();
    error BadListing();
    error BadDelivery();

    modifier onlyHost() {
        if (msg.sender != host) revert NotHost();
        _;
    }

    constructor() {
        host = msg.sender;
    }

    // ------------------------------------------------------------- sunucu

    /// @notice Yeni tur açar; gönderilen tutar salonun koyduğu tahmin ödülüdür.
    /// @dev Başkasının ürünü ancak onun imzaladığı ad ve fiyatlarla açılır; sunucu tabanı düşüremez.
    function createRound(
        string calldata item,
        address seller,
        uint128 startPrice,
        uint128 floorPrice,
        uint128 dropPerBlock,
        uint32 guessBlocks,
        uint32 revealBlocks,
        bytes32 listing,
        uint8 v,
        bytes32 rs,
        bytes32 ss
    ) external payable onlyHost returns (uint256 id) {
        if (roundCount != 0) {
            Round storage prev = rounds[roundCount];
            if (!prev.closed) revert WrongPhase();
        }
        if (
            seller == address(0) || floorPrice == 0 || startPrice <= floorPrice || dropPerBlock == 0
                || guessBlocks == 0 || revealBlocks == 0 || msg.value > type(uint128).max
        ) revert BadRound();

        if (seller != host) {
            address signer = ecrecover(listingDigest(listing, seller, item, startPrice, floorPrice), v, rs, ss);
            if (signer != seller || listingUsed[listing]) revert BadListing();
            listingUsed[listing] = true;
        }

        uint256 steps = (uint256(startPrice) - floorPrice + dropPerBlock - 1) / dropPerBlock;
        if (steps > 100_000) revert BadRound();

        id = ++roundCount;
        Round storage r = rounds[id];
        r.seller = seller;
        r.createdBlock = uint64(block.number);
        r.guessEnd = uint64(block.number) + guessBlocks;
        r.auctionStart = r.guessEnd + READY_BLOCKS;
        r.auctionEnd = r.auctionStart + uint64(steps) + FLOOR_HOLD_BLOCKS;
        r.revealBlocks = revealBlocks;
        r.startPrice = startPrice;
        r.floorPrice = floorPrice;
        r.dropPerBlock = dropPerBlock;
        r.prize = uint128(msg.value);
        r.item = item;
        r.listing = listing;
        emit RoundCreated(id, item, startPrice, msg.value);
    }

    /// @notice Katılan telefonlara tek işlemde oyun parası dağıtır.
    function fundMany(address[] calldata players, uint256 each) external payable onlyHost {
        if (msg.value != players.length * each) revert BadAmount();
        for (uint256 i; i < players.length; ++i) _pay(players[i], each);
    }

    // ------------------------------------------------------------- oyuncu

    /// @param hash keccak256(abi.encode(id, oyuncu, tahmin, tuz))
    /// @param v,r,s sunucunun bu cüzdana verdiği katılım bileti
    function commit(uint256 id, bytes32 hash, uint8 v, bytes32 r, bytes32 s) external {
        Round storage rd = rounds[id];
        if (phaseOf(id) != Phase.Guess) revert WrongPhase();
        if (msg.sender == rd.seller || hash == bytes32(0)) revert NotAllowed();
        address signer = ecrecover(ticketDigest(msg.sender), v, r, s);
        if (signer == address(0) || signer != host) revert BadTicket();
        Entry storage e = entries[id][msg.sender];
        if (e.hash != bytes32(0)) revert AlreadyCommitted();
        e.hash = hash;
        e.commitBlock = uint64(block.number);
        rd.commitCount++;
        emit Committed(id, msg.sender, hash);
    }

    /// @notice O anki fiyattan satın alır; fazla gönderilen para geri döner, fiyat teslime kadar kilitlenir.
    function buy(uint256 id) external payable {
        Round storage r = rounds[id];
        if (phaseOf(id) != Phase.Auction) revert WrongPhase();
        if (msg.sender == r.seller) revert NotAllowed();
        uint256 price = currentPrice(id);
        if (msg.value < price) revert PriceNotMet();

        r.buyer = msg.sender;
        r.salePrice = uint128(price);
        r.revealEnd = uint64(block.number) + r.revealBlocks;
        r.buyerCommitted = entries[id][msg.sender].hash != bytes32(0);

        r.delivery = Delivery.Waiting;
        r.deliverEnd = uint64(block.number) + DELIVERY_BLOCKS;
        emit Sold(id, msg.sender, price);
        if (msg.value > price) _pay(msg.sender, msg.value - price);
    }

    /// @notice Satıştan sonra tahmini açar. Alıcı fiyatı kendisi belirlediği için yarışamaz.
    function reveal(uint256 id, uint128 guess, bytes32 salt) external {
        Round storage r = rounds[id];
        if (phaseOf(id) != Phase.Reveal) revert WrongPhase();
        if (msg.sender == r.buyer) revert NotAllowed();
        Entry storage e = entries[id][msg.sender];
        if (
            e.hash == bytes32(0) || e.revealed || guess > r.startPrice
                || e.hash != keccak256(abi.encode(id, msg.sender, guess, salt))
        ) revert BadReveal();

        e.revealed = true;
        e.guess = guess;
        r.revealCount++;

        uint256 weight = weightOf(msg.sender);
        r.weightedSum += uint256(guess) * weight;
        r.weightTotal += weight;

        uint128 diff = guess > r.salePrice ? guess - r.salePrice : r.salePrice - guess;
        uint256 errorBps = (uint256(diff) * 10_000) / r.salePrice;
        Stats storage st = stats[msg.sender];
        st.rounds++;
        st.totalErrorBps += uint64(errorBps > 10_000 ? 10_000 : errorBps);

        _rank(id, Best(msg.sender, e.commitBlock, guess, diff));
        emit Revealed(id, msg.sender, guess, diff);
    }

    /// @notice Turu kapatır ve ödülü dağıtır. Herkes çağırabilir.
    function settle(uint256 id) external {
        Phase p = phaseOf(id);
        Round storage r = rounds[id];
        if (p == Phase.Expired) {
            r.closed = true;
            credit[host] += r.prize;
            emit Unsold(id);
            return;
        }
        uint256 expected = r.commitCount - (r.buyerCommitted ? 1 : 0);
        if (p != Phase.RevealOver && !(p == Phase.Reveal && r.revealCount == expected)) revert WrongPhase();
        r.closed = true;
        emit Settled(id, r.salePrice, crowdPrice(id));

        Best[3] memory b = best[id];
        uint256 prize = r.prize;
        if (b[0].player == address(0)) {
            credit[host] += prize;
            return;
        }
        uint256 second = b[1].player == address(0) ? 0 : (prize * 30) / 100;
        uint256 third = b[2].player == address(0) ? 0 : (prize * 20) / 100;
        _prize(id, b[0].player, 1, prize - second - third);
        if (second != 0) _prize(id, b[1].player, 2, second);
        if (third != 0) _prize(id, b[2].player, 3, third);
    }

    // ------------------------------------------------------------- teslim

    /// @notice Alıcı ürünü teslim aldığını onaylar; para satıcıya geçer.
    function confirmDelivery(uint256 id) external {
        Round storage r = rounds[id];
        if (msg.sender != r.buyer) revert NotAllowed();
        if (r.delivery != Delivery.Waiting && r.delivery != Delivery.Disputed) revert BadDelivery();
        _paySeller(id, r);
    }

    /// @notice Alıcı sorun bildirir; süre durur, kararı salon verir.
    function dispute(uint256 id) external {
        Round storage r = rounds[id];
        if (msg.sender != r.buyer) revert NotAllowed();
        if (r.delivery != Delivery.Waiting || block.number > r.deliverEnd) revert BadDelivery();
        r.delivery = Delivery.Disputed;
        emit DeliveryChanged(id, Delivery.Disputed);
    }

    /// @notice Satıcı satıştan vazgeçer; alıcı parasının tamamını geri alır.
    function cancelSale(uint256 id) external {
        Round storage r = rounds[id];
        if (msg.sender != r.seller) revert NotAllowed();
        if (r.delivery != Delivery.Waiting && r.delivery != Delivery.Disputed) revert BadDelivery();
        _refund(id, r);
    }

    /// @notice Alıcı süre bitene kadar ses çıkarmazsa para satıcıya geçer. Herkes çağırabilir.
    function release(uint256 id) external {
        Round storage r = rounds[id];
        if (r.delivery != Delivery.Waiting || block.number <= r.deliverEnd) revert BadDelivery();
        _paySeller(id, r);
    }

    /// @notice Salon yalnızca alıcının sorun bildirdiği satışta karar verebilir.
    function resolve(uint256 id, bool toSeller) external onlyHost {
        Round storage r = rounds[id];
        if (r.delivery != Delivery.Disputed) revert BadDelivery();
        if (toSeller) _paySeller(id, r);
        else _refund(id, r);
    }

    function withdraw() external {
        uint256 amount = credit[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        credit[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok);
    }

    // ------------------------------------------------------------- okuma

    function currentPrice(uint256 id) public view returns (uint256) {
        Round storage r = rounds[id];
        if (r.salePrice != 0) return r.salePrice;
        if (block.number <= r.auctionStart) return r.startPrice;
        uint256 drop = (block.number - r.auctionStart) * uint256(r.dropPerBlock);
        uint256 range = uint256(r.startPrice) - r.floorPrice;
        return drop >= range ? r.floorPrice : r.startPrice - drop;
    }

    function phaseOf(uint256 id) public view returns (Phase) {
        Round storage r = rounds[id];
        if (r.createdBlock == 0) return Phase.None;
        if (r.closed) return r.buyer == address(0) ? Phase.Unsold : Phase.Done;
        if (r.buyer != address(0)) return block.number <= r.revealEnd ? Phase.Reveal : Phase.RevealOver;
        if (block.number < r.guessEnd) return Phase.Guess;
        if (block.number < r.auctionStart) return Phase.Ready;
        return block.number <= r.auctionEnd ? Phase.Auction : Phase.Expired;
    }

    function getRound(uint256 id) external view returns (Round memory) {
        return rounds[id];
    }

    /// @notice Ekranın ihtiyacı olan her şeyi tek sorguda verir.
    function live() external view returns (uint256 blockNumber, uint256 id, Round memory round) {
        return (block.number, roundCount, rounds[roundCount]);
    }

    function balancesOf(address[] calldata list) external view returns (uint256[] memory out) {
        out = new uint256[](list.length);
        for (uint256 i; i < list.length; ++i) out[i] = list[i].balance;
    }

    function getBest(uint256 id) external view returns (Best[3] memory) {
        return best[id];
    }

    /// @notice Geçmişte iyi tahmin edenin sözü daha ağır basar (yeni oyuncu 10, kusursuz 100).
    function weightOf(address player) public view returns (uint256) {
        Stats memory s = stats[player];
        if (s.rounds == 0) return 10;
        return 10_000 / (uint256(s.totalErrorBps) / s.rounds + 100) + (s.totalErrorBps == 0 ? 0 : 1);
    }

    /// @notice Salonun ağırlıklı ortak tahmini; diğer uygulamalar okuyabilir.
    function crowdPrice(uint256 id) public view returns (uint256) {
        Round storage r = rounds[id];
        return r.weightTotal == 0 ? 0 : r.weightedSum / r.weightTotal;
    }

    /// @notice Aynı adlı ürünün teslim edilmiş son satışlarının orta değeri; iade edilenler sayılmaz. Her alıcı yalnızca en yeni satışıyla sayılır;
    ///         böylece tek bir şişirilmiş satış veya aynı cüzdanın tekrar alması fiyatı belirleyemez.
    /// @return price orta değer (satış yoksa 0)
    /// @return count hesaba giren farklı alıcı sayısı; okuyan uygulama alt sınırını kendisi koymalı
    function marketPrice(string calldata item) external view returns (uint256 price, uint256 count) {
        Sale[] storage all = sales[keccak256(bytes(item))];
        uint256 n = all.length;
        uint256 size = n < MARKET_WINDOW ? n : MARKET_WINDOW;
        address[] memory buyers = new address[](size);
        uint256[] memory sorted = new uint256[](size);
        for (uint256 i; i < size; ++i) {
            Sale memory s = all[n - 1 - i];
            bool seen;
            for (uint256 j; j < count; ++j) if (buyers[j] == s.buyer) seen = true;
            if (seen) continue;
            buyers[count] = s.buyer;
            uint256 k = count++;
            for (; k > 0 && sorted[k - 1] > s.price; --k) sorted[k] = sorted[k - 1];
            sorted[k] = s.price;
        }
        if (count == 0) return (0, 0);
        price = count % 2 == 1 ? sorted[count / 2] : (sorted[count / 2 - 1] + sorted[count / 2]) / 2;
    }

    function ticketDigest(address player) public view returns (bytes32) {
        bytes32 inner = keccak256(abi.encode(address(this), block.chainid, player));
        return keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", inner));
    }

    function listingDigest(bytes32 listing, address seller, string calldata item, uint128 startPrice, uint128 floorPrice)
        public view returns (bytes32)
    {
        bytes32 inner = keccak256(
            abi.encode(address(this), block.chainid, listing, seller, keccak256(bytes(item)), startPrice, floorPrice)
        );
        return keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", inner));
    }

    // ------------------------------------------------------------- iç

    function _paySeller(uint256 id, Round storage r) private {
        r.delivery = Delivery.Paid;
        uint256 fee = (uint256(r.salePrice) * FEE_BPS) / 10_000;
        credit[host] += fee;
        sales[keccak256(bytes(r.item))].push(Sale(r.buyer, r.salePrice));
        emit DeliveryChanged(id, Delivery.Paid);
        _pay(r.seller, r.salePrice - fee);
    }

    function _refund(uint256 id, Round storage r) private {
        r.delivery = Delivery.Refunded;
        emit DeliveryChanged(id, Delivery.Refunded);
        _pay(r.buyer, r.salePrice);
    }

    function _better(Best memory a, Best memory b) private pure returns (bool) {
        if (b.player == address(0)) return true;
        if (a.diff != b.diff) return a.diff < b.diff;
        return a.commitBlock < b.commitBlock; // eşitlikte önce mühürleyen
    }

    function _rank(uint256 id, Best memory x) private {
        Best[3] storage b = best[id];
        for (uint256 i; i < 3; ++i) {
            if (_better(x, b[i])) {
                for (uint256 j = 2; j > i; --j) b[j] = b[j - 1];
                b[i] = x;
                return;
            }
        }
    }

    function _prize(uint256 id, address player, uint256 place, uint256 amount) private {
        _pay(player, amount);
        emit PrizePaid(id, player, place, amount);
    }

    /// @dev Alıcı parayı reddederse tur kilitlenmesin diye tutar alacağa yazılır.
    function _pay(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount, gas: 30_000}("");
        if (!ok) credit[to] += amount;
    }
}
