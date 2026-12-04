import { useLivePrice } from './liveStore';

// Small coins need more than two decimals to show any movement.
function format(value) {
    return value.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: value >= 1 ? 2 : 8,
    });
}

/* eslint-disable react/prop-types */
// Shows the live Coinbase price, or the REST snapshot until one arrives.
const LivePrice = ({ coinSymbol, snapshot, currencySymbol }) => {
    const live = useLivePrice(coinSymbol);
    const value = live ?? snapshot;
    return (
        <span title={live === undefined ? 'CoinGecko snapshot' : 'Live from Coinbase'}>
            {currencySymbol} {value === undefined || value === null ? '-' : format(value)}
            {live !== undefined && <span style={{ color: 'rgb(14, 203, 129)', marginLeft: 6 }}>●</span>}
        </span>
    );
};

export default LivePrice;
