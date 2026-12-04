import { Typography } from '@mui/material';
import { useFeedStatus } from './liveStore';

const ms = (value) => (value === null || value === undefined ? '-' : `${Math.round(value)} ms`);
const count = (value) => (value === null || value === undefined ? '-' : value.toLocaleString('en-US'));

const FeedStatus = () => {
    const status = useFeedStatus();
    if (status.state === 'off') return null;
    return (
        <Typography variant="body2" sx={{ color: 'darkgrey', marginBottom: 2 }} data-testid="feed-status">
            Coinbase feed: <strong>{status.state}</strong> · {status.products} products
            {' · '}{count(status.messagesPerMinute)} msgs/min ({count(status.tradesPerMinute)} trades)
            {' · '}receive-to-paint p50 {ms(status.latency?.p50)}, p95 {ms(status.latency?.p95)}
            {' · '}gaps {count(status.gaps)} · resyncs {count(status.resyncs)} · reconnects {count(status.reconnects)}
            {' · '}window {count(status.seconds)} s
        </Typography>
    );
};

export default FeedStatus;
