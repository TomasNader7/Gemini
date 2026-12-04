// Rolling latency percentiles and message rate. No React.

export function percentile(values, p) {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.ceil((p / 100) * sorted.length) - 1;
    return sorted[Math.max(0, index)];
}

export function createLatencyWindow(size = 5000) {
    const samples = [];
    return {
        add(ms) {
            samples.push(ms);
            if (samples.length > size) samples.shift();
        },
        summary: () => ({
            count: samples.length,
            p50: percentile(samples, 50),
            p95: percentile(samples, 95),
        }),
    };
}

// Feed it running totals once a second; it reports the rate over the last minute.
export function createRateWindow(windowMs = 60000) {
    const points = [];
    return {
        add(time, total) {
            points.push({ time, total });
            while (points.length > 2 && time - points[1].time >= windowMs) points.shift();
        },
        perMinute() {
            if (points.length < 2) return null;
            const first = points[0];
            const last = points[points.length - 1];
            const elapsed = last.time - first.time;
            return elapsed > 0 ? Math.round(((last.total - first.total) * 60000) / elapsed) : null;
        },
        seconds: () => (points.length < 2 ? 0 : Math.round((points[points.length - 1].time - points[0].time) / 1000)),
    };
}
