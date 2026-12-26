const { expect } = require('chai');
const { ethers, artifacts, network } = require('hardhat');
const { loadFixture, time } = require('@nomicfoundation/hardhat-network-helpers');

describe('TwtUsdAdapter', function () {
  before(async function () {
    if (network.name !== 'hardhat' || (await ethers.provider.getNetwork()).chainId !== 31337n) {
      throw new Error('Adapter tests must run on the isolated Hardhat network');
    }
  });

  async function deployFixture() {
    const Feed = await ethers.getContractFactory('TwtAdapterMock');
    const twt = await Feed.deploy(18, ethers.parseUnits('0.00054', 18));
    const bnb = await Feed.deploy(8, ethers.parseUnits('466', 8));
    const Adapter = await ethers.getContractFactory('TwtUsdAdapter');
    const adapter = await Adapter.deploy(await twt.getAddress(), await bnb.getAddress(), 86400, 54);
    return { twt, bnb, Adapter, adapter };
  }

  it('converts an 18-decimal TWT/BNB price and an 8-decimal BNB/USD price to USD', async function () {
    const { adapter } = await loadFixture(deployFixture);
    expect(await adapter.decimals()).to.equal(8);
    const result = await adapter.latestRoundData();
    expect(result[1]).to.equal(ethers.parseUnits('0.25164', 8));
    expect(result[0]).to.equal(1);
    expect(result[4]).to.equal(1);
  });

  it('returns the oldest input timestamp and rounds the USD price upward', async function () {
    const { twt, bnb, adapter } = await loadFixture(deployFixture);
    const now = await time.latest();
    await twt.setData(3, 1, now - 20, 3);
    await bnb.setData(5, 1, now - 10, 5);
    const result = await adapter.latestRoundData();
    expect(result[1]).to.equal(1);
    expect(result[2]).to.equal(now - 20);
    expect(result[3]).to.equal(now - 20);
  });

  it('rejects invalid addresses, ages, and input decimals during deployment', async function () {
    const { twt, bnb, Adapter } = await loadFixture(deployFixture);
    const twtAddress = await twt.getAddress();
    const bnbAddress = await bnb.getAddress();
    await expect(Adapter.deploy(ethers.ZeroAddress, bnbAddress, 86400, 54)).to.be.revertedWith('invalid feed');
    await expect(Adapter.deploy(twtAddress, twtAddress, 86400, 54)).to.be.revertedWith('invalid feed');
    await expect(Adapter.deploy(twtAddress, bnbAddress, 0, 54)).to.be.revertedWith('invalid max age');
    await expect(Adapter.deploy(twtAddress, bnbAddress, 86401, 54)).to.be.revertedWith('invalid max age');
    await expect(Adapter.deploy(twtAddress, bnbAddress, 86400, 86401)).to.be.revertedWith('invalid max age');
    await expect(Adapter.deploy(bnbAddress, twtAddress, 86400, 54)).to.be.revertedWith('invalid decimals');
  });

  for (const feedName of ['twt', 'bnb']) {
    it(`rejects invalid answers, timestamps, and rounds from ${feedName}`, async function () {
      const fixture = await loadFixture(deployFixture);
      const feed = fixture[feedName];
      const now = await time.latest();
      for (const [round, answer, updated, answered, reason] of [
        [1, 0, now, 1, 'invalid price'],
        [1, -1, now, 1, 'invalid price'],
        [1, 1, 0, 1, 'invalid price'],
        [1, 1, now + 1000, 1, 'invalid price'],
        [0, 1, now, 0, 'invalid round'],
        [3, 1, now, 2, 'invalid round'],
      ]) {
        await feed.setData(round, answer, updated, answered);
        await expect(fixture.adapter.latestRoundData()).to.be.revertedWith(reason);
      }
    });

    it(`rejects changed decimals from ${feedName}`, async function () {
      const fixture = await loadFixture(deployFixture);
      await fixture[feedName].setDecimals(12);
      await expect(fixture.adapter.latestRoundData()).to.be.revertedWith('feed decimals changed');
    });
  }

  it('rejects a stale TWT feed even while BNB/USD is fresh', async function () {
    const { twt, bnb, adapter } = await loadFixture(deployFixture);
    const now = await time.latest();
    await twt.setData(1, 100, now - 86401, 1);
    await bnb.setData(1, 100, now, 1);
    await expect(adapter.latestRoundData()).to.be.revertedWith('stale price');
  });

  it('rejects a stale BNB/USD feed even while TWT/BNB is fresh', async function () {
    const { twt, bnb, adapter } = await loadFixture(deployFixture);
    const now = await time.latest();
    await twt.setData(1, 100, now, 1);
    await bnb.setData(1, 100, now - 55, 1);
    await expect(adapter.latestRoundData()).to.be.revertedWith('stale price');
  });

  it('fails closed when the computed price cannot fit in an int256', async function () {
    const { twt, bnb, adapter } = await loadFixture(deployFixture);
    const now = await time.latest();
    await twt.setData(1, ethers.MaxInt256, now, 1);
    await bnb.setData(1, ethers.MaxInt256, now, 1);
    await expect(adapter.latestRoundData()).to.be.reverted;
  });

  it('integrates with the local quota oracle and propagates stale feed failures', async function () {
    if (!(await artifacts.artifactExists('OBZQuotaOracle'))) this.skip();
    const { twt, bnb, adapter } = await loadFixture(deployFixture);
    const Feed = await ethers.getContractFactory('TwtAdapterMock');
    const usdt = await Feed.deploy(18, 1);
    const obz = await Feed.deploy(18, 1);
    const twtToken = await Feed.deploy(18, 1);
    const usdtUsd = await Feed.deploy(8, ethers.parseUnits('1', 8));
    const Oracle = await ethers.getContractFactory('OBZQuotaOracle');
    const oracle = await Oracle.deploy(await usdt.getAddress(), await obz.getAddress());
    await oracle.setFeed(await usdt.getAddress(), await usdtUsd.getAddress(), 86400);
    await oracle.setFeed(await twtToken.getAddress(), await adapter.getAddress(), 86400);
    expect(await oracle.quoteUsdt(await twtToken.getAddress(), ethers.parseEther('1')))
      .to.equal(ethers.parseEther('0.25164'));
    const now = await time.latest();
    await twt.setData(1, ethers.parseUnits('0.00054', 18), now, 1);
    await bnb.setData(1, ethers.parseUnits('466', 8), now - 55, 1);
    await expect(oracle.quoteUsdt(await twtToken.getAddress(), ethers.parseEther('1')))
      .to.be.revertedWith('stale price');
  });
});