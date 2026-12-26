pragma solidity ^0.8.20;

contract TwtAdapterMock {
    uint8 public decimals;
    uint80 public roundId = 1;
    int256 public answer;
    uint256 public updatedAt;
    uint80 public answeredInRound = 1;

    constructor(uint8 decimals_, int256 answer_) {
        decimals = decimals_;
        answer = answer_;
        updatedAt = block.timestamp;
    }

    function setDecimals(uint8 value) external { decimals = value; }
    function setData(uint80 round_, int256 answer_, uint256 updated_, uint80 answered_) external {
        roundId = round_;
        answer = answer_;
        updatedAt = updated_;
        answeredInRound = answered_;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (roundId, answer, updatedAt, updatedAt, answeredInRound);
    }
}