import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Box } from "@mui/material"; 
import "./App.css";
import Header from "./components/Header";
import Homepage from "./pages/Homepage";
import CoinPage from "./pages/CoinPage";
import Alert from "./components/Alert";
import { CryptoState } from "./CryptoContext";
import { useCoinbaseFeed } from "./live/liveStore";

function App() {
    const { coins, currency } = CryptoState();
    useCoinbaseFeed(coins, currency);

    return (
        <BrowserRouter>
            <Box
                sx={{
                    background: "#14161a",
                    color: "white",
                    minHeight: "100vh"
                }}
            >
                <Header />
                <Routes>
                    <Route path="/" element={<Homepage />} exact />
                    <Route path="/coins/:id" element={<CoinPage />} />
                </Routes>
            </Box>
            <Alert />
        </BrowserRouter>
    );
}

export default App;
