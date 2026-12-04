// Client for the public Coinbase Exchange market-data WebSocket (no API key).
// Plain JavaScript with no React, so it can be tested in Node.
//
// Channels:
//   matches   - one message per trade, with a per-product trade_id that goes up by 1
//   heartbeat - one per product per second, carrying the latest trade_id
// Coinbase documents that messages on `matches` can be dropped, so trade_id is
// used to detect holes and the heartbeat to notice a missed latest trade.

export const WS_URL = 'wss://ws-feed.exchange.coinbase.com';
export const REST_URL = 'https://api.exchange.coinbase.com';

export function createCoinbaseFeed({
    productIds,
    onPrice,
    onState = () => {},
    WebSocketImpl = globalThis.WebSocket,
    fetchImpl = (url) => fetch(url),
    now = () => performance.now(),
    random = Math.random,
    staleAfterMs = 10000,
    baseDelayMs = 500,
    maxDelayMs = 30000,
}) {
    const lastTradeId = new Map();   // newest trade applied, per product
    const announcedId = new Map();   // trade_id from the previous heartbeat
    const resyncing = new Set();
    const stats = { messages: 0, trades: 0, gaps: 0, missed: 0, resyncs: 0, reconnects: 0 };

    let socket = null;
    let stopped = true;
    let attempt = 0;
    let lastMessageAt = 0;
    let reconnectTimer = null;
    let watchdog = null;

    function connect() {
        reconnectTimer = null;
        onState('connecting');
        lastMessageAt = now();
        const ws = new WebSocketImpl(WS_URL);
        socket = ws;
        ws.onopen = () => {
            // Coinbase disconnects clients that do not subscribe within 5 seconds.
            ws.send(JSON.stringify({
                type: 'subscribe',
                product_ids: productIds,
                channels: ['matches', 'heartbeat'],
            }));
        };
        ws.onmessage = (event) => handle(event.data);
        ws.onclose = () => drop(ws);
        ws.onerror = () => drop(ws);
    }

    // Detach first: a dead connection may report its close late or never.
    function drop(ws) {
        if (ws !== socket) return;
        socket = null;
        ws.onopen = ws.onmessage = ws.onclose = null;
        ws.onerror = () => {};
        ws.close();
        if (stopped) return;
        onState('reconnecting');
        // Exponential backoff with full jitter, so many clients do not retry in step.
        const delay = random() * Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
        attempt += 1;
        stats.reconnects += 1;
        reconnectTimer = setTimeout(connect, delay);
    }

    function apply(productId, tradeId, price, receivedAt) {
        if (tradeId <= (lastTradeId.get(productId) ?? 0)) return; // old or duplicate
        lastTradeId.set(productId, tradeId);
        onPrice(productId, Number(price), receivedAt);
    }

    function handle(raw) {
        const receivedAt = now();
        let msg;
        try {
            msg = JSON.parse(raw);
        } catch {
            return;
        }
        lastMessageAt = receivedAt;
        stats.messages += 1;

        if (msg.type === 'last_match') {
            // Sent once per product after subscribing: the starting point.
            // After a reconnect it also brings the price up to date.
            apply(msg.product_id, msg.trade_id, msg.price, receivedAt);
        } else if (msg.type === 'match') {
            attempt = 0; // live data is flowing, reset the backoff
            const last = lastTradeId.get(msg.product_id);
            if (last !== undefined && msg.trade_id > last + 1) {
                stats.gaps += 1;
                stats.missed += msg.trade_id - last - 1;
            }
            stats.trades += 1;
            apply(msg.product_id, msg.trade_id, msg.price, receivedAt);
        } else if (msg.type === 'heartbeat') {
            attempt = 0;
            onState('live');
            // A trade announced one heartbeat ago that we still have not seen was lost.
            const previous = announcedId.get(msg.product_id);
            announcedId.set(msg.product_id, msg.last_trade_id);
            if (previous !== undefined && previous > (lastTradeId.get(msg.product_id) ?? 0)) {
                resync(msg.product_id);
            }
        } else if (msg.type === 'error') {
            console.error('Coinbase feed error:', msg.message, msg.reason);
        }
    }

    async function resync(productId) {
        if (resyncing.has(productId)) return;
        resyncing.add(productId);
        try {
            const response = await fetchImpl(`${REST_URL}/products/${productId}/ticker`);
            if (!response.ok) return;
            const ticker = await response.json();
            if (stopped) return;
            stats.resyncs += 1;
            apply(productId, ticker.trade_id, ticker.price, now());
        } catch (error) {
            console.warn(`Resync failed for ${productId}:`, error.message);
        } finally {
            resyncing.delete(productId);
        }
    }

    return {
        start() {
            if (!stopped) return;
            stopped = false;
            connect();
            watchdog = setInterval(() => {
                // Heartbeats arrive every second, so silence means the link is dead.
                if (socket && now() - lastMessageAt > staleAfterMs) drop(socket);
            }, 1000);
        },
        stop() {
            stopped = true;
            clearTimeout(reconnectTimer);
            clearInterval(watchdog);
            if (socket) drop(socket);
            onState('off');
        },
        stats: () => ({ ...stats }),
    };
}

// Map the coins on screen (CoinGecko symbols) to Coinbase USD products.
export function pickProducts(coins, products) {
    const online = new Set(products
        .filter((p) => p.quote_currency === 'USD' && p.status === 'online' && !p.trading_disabled)
        .map((p) => p.id));
    const picked = new Map(); // productId -> reference price
    for (const coin of coins) {
        const id = `${coin.symbol.toUpperCase()}-USD`;
        if (online.has(id) && !picked.has(id)) picked.set(id, coin.current_price);
    }
    return picked;
}

// Two different assets can share a ticker symbol. Reject a live price that is
// nowhere near the snapshot price from CoinGecko.
export function plausiblePrice(price, reference, tolerance = 0.2) {
    if (!reference) return false;
    return Math.abs(price / reference - 1) <= tolerance;
}
