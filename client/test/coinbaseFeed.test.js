import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createCoinbaseFeed, pickProducts, plausiblePrice } from '../src/live/coinbaseFeed.js';
import { createRateWindow, percentile } from '../src/live/metrics.js';

function setup(options = {}) {
    const sockets = [];
    class FakeSocket {
        constructor() { this.sent = []; this.closed = false; sockets.push(this); }
        send(data) { this.sent.push(JSON.parse(data)); }
        close() { this.closed = true; }
        emit(message) { this.onmessage?.({ data: JSON.stringify(message) }); }
    }
    const prices = [];
    const clock = { value: 0 };
    const feed = createCoinbaseFeed({
        productIds: ['BTC-USD'],
        onPrice: (id, price) => prices.push([id, price]),
        WebSocketImpl: FakeSocket,
        now: () => clock.value,
        random: () => 1,
        ...options,
    });
    return { feed, sockets, prices, clock };
}

const match = (trade_id, price, type = 'match') => ({ type, product_id: 'BTC-USD', trade_id, price });
const heartbeat = (last_trade_id) => ({ type: 'heartbeat', product_id: 'BTC-USD', last_trade_id });

test('subscribes to matches and heartbeat on open', () => {
    const { feed, sockets } = setup();
    feed.start();
    sockets[0].onopen();
    assert.deepEqual(sockets[0].sent[0].channels, ['matches', 'heartbeat']);
    feed.stop();
});

test('applies trades in order, ignores old ones, counts holes', () => {
    const { feed, sockets, prices } = setup();
    feed.start();
    sockets[0].emit(match(10, '100', 'last_match'));
    sockets[0].emit(match(11, '101'));
    sockets[0].emit(match(11, '999'));
    sockets[0].emit(match(9, '999'));
    sockets[0].emit(match(15, '105'));
    assert.deepEqual(prices.map((p) => p[1]), [100, 101, 105]);
    assert.equal(feed.stats().gaps, 1);
    assert.equal(feed.stats().missed, 3);
    feed.stop();
});

test('resyncs over REST only when a trade stays missing for a full heartbeat', async () => {
    const urls = [];
    const fetchImpl = async (url) => {
        urls.push(url);
        return { ok: true, json: async () => ({ trade_id: 12, price: '102' }) };
    };
    const { feed, sockets, prices } = setup({ fetchImpl });
    feed.start();
    sockets[0].emit(match(10, '100', 'last_match'));
    sockets[0].emit(heartbeat(12));
    assert.equal(urls.length, 0); // the trade may still be on its way
    sockets[0].emit(heartbeat(12));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(urls.length, 1);
    assert.deepEqual(prices.at(-1), ['BTC-USD', 102]);
    feed.stop();
});

test('reconnects with growing delays and stops cleanly', () => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const { feed, sockets } = setup();
    feed.start();
    sockets[0].onclose();
    mock.timers.tick(499);
    assert.equal(sockets.length, 1);
    mock.timers.tick(1);
    assert.equal(sockets.length, 2);
    sockets[1].onclose();
    mock.timers.tick(999);
    assert.equal(sockets.length, 2);
    mock.timers.tick(1);
    assert.equal(sockets.length, 3);
    feed.stop();
    mock.timers.tick(60000);
    assert.equal(sockets.length, 3);
    assert.ok(sockets[2].closed);
    mock.timers.reset();
});

test('watchdog replaces a silent connection', () => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const { feed, sockets, clock } = setup();
    feed.start();
    clock.value = 10001;
    mock.timers.tick(1000);
    assert.ok(sockets[0].closed);
    mock.timers.tick(500);
    assert.equal(sockets.length, 2);
    feed.stop();
    mock.timers.reset();
});

test('picks online USD products and rejects look-alike symbols', () => {
    const coins = [{ symbol: 'btc', current_price: 100 }, { symbol: 'zzz', current_price: 1 }];
    const products = [{ id: 'BTC-USD', quote_currency: 'USD', status: 'online' }];
    assert.deepEqual([...pickProducts(coins, products)], [['BTC-USD', 100]]);
    assert.ok(plausiblePrice(101, 100));
    assert.ok(!plausiblePrice(5, 100));
});

test('percentile and per-minute rate', () => {
    assert.equal(percentile([5, 1, 3, 2, 4], 50), 3);
    assert.equal(percentile([], 95), null);
    const rate = createRateWindow();
    rate.add(0, 0);
    rate.add(30000, 900);
    assert.equal(rate.perMinute(), 1800);
});
