pragma solidity ^0.8.20;

import "@openzeppelin/contracts/utils/math/Math.sol";

interface ITwtAdapterFeed {
    function decimals() external view returns (uint8);
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
}

contract TwtUsdAdapter {
    ITwtAdapterFeed public immutable twtBnbFeed;
    ITwtAdapterFeed public immutable bnbUsdFeed;
    uint32 public immutable twtMaxAge;
    uint32 public immutable bnbMaxAge;

    constructor(address twtBnb, address bnbUsd, uint32 twtAge, uint32 bnbAge) {
        require(twtBnb != bnbUsd && twtBnb.code.length != 0 && bnbUsd.code.length != 0, "invalid feed");
        require(twtAge > 0 && twtAge <= 1 days && bnbAge > 0 && bnbAge <= 1 days, "invalid max age");
        require(ITwtAdapterFeed(twtBnb).decimals() == 18 && ITwtAdapterFeed(bnbUsd).decimals() == 8, "invalid decimals");
        twtBnbFeed = ITwtAdapterFeed(twtBnb);
        bnbUsdFeed = ITwtAdapterFeed(bnbUsd);
        twtMaxAge = twtAge;
        bnbMaxAge = bnbAge;
    }

    function decimals() external pure returns (uint8) {
        return 8;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        (uint256 twtPrice, uint256 twtUpdatedAt) = _price(twtBnbFeed, 18, twtMaxAge);
        (uint256 bnbPrice, uint256 bnbUpdatedAt) = _price(bnbUsdFeed, 8, bnbMaxAge);
        uint256 price = Math.mulDiv(twtPrice, bnbPrice, 1e18, Math.Rounding.Ceil);
        require(price <= uint256(type(int256).max), "price overflow");
        uint256 updatedAt = twtUpdatedAt < bnbUpdatedAt ? twtUpdatedAt : bnbUpdatedAt;
        return (1, int256(price), updatedAt, updatedAt, 1);
    }

    function _price(ITwtAdapterFeed feed, uint8 expectedDecimals, uint32 maxAge) private view returns (uint256, uint256) {
        require(feed.decimals() == expectedDecimals, "feed decimals changed");
        (uint80 roundId, int256 answer,, uint256 updatedAt, uint80 answeredInRound) = feed.latestRoundData();
        require(roundId != 0 && answeredInRound >= roundId, "invalid round");
        require(answer > 0 && updatedAt != 0 && updatedAt <= block.timestamp, "invalid price");
        require(block.timestamp - updatedAt <= maxAge, "stale price");
        return (uint256(answer), updatedAt);
    }
}