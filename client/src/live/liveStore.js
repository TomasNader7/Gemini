// Holds live prices outside React state, so a trade on one coin re-renders only
// that coin's price cell instead of every component reading the context.
import { useEffect, useSyncExternalStore } from 'react';
import { createCoinbaseFeed, pickProducts, plausiblePrice, REST_URL } from './coinbaseFeed';
import { createLatencyWindow, createRateWindow } from './metrics';

const prices = new Map();     // productId -> latest price shown
const listeners = new Map();  // productId -> Set of callbacks
const statusListeners = new Set();
const idle = { state: 'off', products: 0 };
let status = idle;

function publishStatus(change) {
    status = { ...status, ...change };
    statusListeners.forEach((callback) => callback());
}

function startFeed(references) {
    const latency = createLatencyWindow();
    const messageRate = createRateWindow();
    const tradeRate = createRateWindow();
    const pending = new Map();  // productId -> { price, receivedAt }
    const accepted = new Set();
    const rejected = new Set();
    let frame = null;

    // Apply at most one update per coin per screen frame, keeping only the newest price.
    function flush() {
        frame = null;
        const batch = [...pending];
        pending.clear();
        for (const [productId, update] of batch) {
            prices.set(productId, update.price);
            listeners.get(productId)?.forEach((callback) => callback());
        }
        // The next frame runs after React has committed and the browser has painted.
        requestAnimationFrame(() => {
            if (document.hidden) return;
            const painted = performance.now();
            batch.forEach(([, update]) => latency.add(painted - update.receivedAt));
        });
    }

    const feed = createCoinbaseFeed({
        productIds: [...references.keys()],
        onState: (state) => {
            if (state !== status.state) publishStatus({ state });
        },
        onPrice: (productId, price, receivedAt) => {
            if (rejected.has(productId)) return;
            if (!accepted.has(productId)) {
                if (!plausiblePrice(price, references.get(productId))) {
                    rejected.add(productId);
                    return;
                }
                accepted.add(productId);
            }
            // Keep the oldest receive time, so latency reports the worst case in a batch.
            const waiting = pending.get(productId);
            pending.set(productId, { price, receivedAt: waiting?.receivedAt ?? receivedAt });
            if (frame === null) frame = requestAnimationFrame(flush);
        },
    });

    const ticker = setInterval(() => {
        const stats = feed.stats();
        const time = performance.now();
        messageRate.add(time, stats.messages);
        tradeRate.add(time, stats.trades);
        publishStatus({
            ...stats,
            products: references.size - rejected.size,
            messagesPerMinute: messageRate.perMinute(),
            tradesPerMinute: tradeRate.perMinute(),
            seconds: messageRate.seconds(),
            latency: latency.summary(),
        });
    }, 1000);

    feed.start();

    return () => {
        clearInterval(ticker);
        if (frame !== null) cancelAnimationFrame(frame);
        feed.stop();
        prices.clear();
        listeners.forEach((set) => set.forEach((callback) => callback()));
        status = idle;
        statusListeners.forEach((callback) => callback());
    };
}

// REST gives the snapshot (the coin list); this subscribes to updates for those coins.
export function useCoinbaseFeed(coins, currency) {
    const symbols = coins.map((coin) => coin.symbol).join(',');

    useEffect(() => {
        if (currency !== 'USD' || !symbols) return undefined;
        let cancelled = false;
        let stop = null;
        (async () => {
            try {
                const response = await fetch(`${REST_URL}/products`);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const references = pickProducts(coins, await response.json());
                if (!cancelled && references.size > 0) stop = startFeed(references);
            } catch (error) {
                console.error('Live prices unavailable:', error.message);
            }
        })();
        return () => {
            cancelled = true;
            stop?.();
        };
        // `coins` is a new array on every refetch; restart only if the symbols change.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [symbols, currency]);
}

export function useLivePrice(symbol) {
    const productId = `${symbol?.toUpperCase()}-USD`;
    return useSyncExternalStore(
        (callback) => {
            if (!listeners.has(productId)) listeners.set(productId, new Set());
            listeners.get(productId).add(callback);
            return () => listeners.get(productId).delete(callback);
        },
        () => prices.get(productId),
    );
}

export function useFeedStatus() {
    return useSyncExternalStore(
        (callback) => {
            statusListeners.add(callback);
            return () => statusListeners.delete(callback);
        },
        () => status,
    );
}
