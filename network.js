'use strict';

const N = {};

function net(key, coin, label, min, conf, val, scheme, chain, wfee, wmin) {
  N[key] = { coin, label, min, conf, val, scheme, chain: chain || 0, wfee, wmin: wmin || min };
}

net('USDT | TRC20', 'USDT', 'Tron (TRC20)', 10, '1 подтверждение', 'tron', 'tron:', 0, 1, 10);
net('USDT | ERC20', 'USDT', 'Ethereum (ERC20)', 20, '12 подтверждений', 'evm', 'ethereum:', 1, 5, 20);
net('USDT | BEP20', 'USDT', 'BNB Chain (BEP20)', 1, '15 подтверждений', 'evm', 'ethereum:', 56, 0.5, 1);
net('USDT | SOL', 'USDT', 'Solana (SPL)', 1, '~1 подтверждение', 'sol', 'solana:', 0, 0.2, 1);
net('USDT | TON', 'USDT', 'TON', 1, '1 подтверждение', 'ton', 'ton://transfer/', 0, 0.2, 1);
net('USDT | POLYGON', 'USDT', 'Polygon', 1, '30 подтверждений', 'evm', 'ethereum:', 137, 0.5, 1);
net('USDT | ARBITRUM', 'USDT', 'Arbitrum One', 1, '12 подтверждений', 'evm', 'ethereum:', 42161, 0.5, 1);
net('USDT | OPTIMISM', 'USDT', 'Optimism', 1, '12 подтверждений', 'evm', 'ethereum:', 10, 0.5, 1);
net('USDT | BASE', 'USDT', 'Base', 1, '12 подтверждений', 'evm', 'ethereum:', 8453, 0.5, 1);
net('USDT | AVALANCHE', 'USDT', 'Avalanche C-Chain', 1, '12 подтверждений', 'evm', 'ethereum:', 43114, 0.5, 1);
net('USDT | OMNI', 'USDT', 'Omni (Bitcoin)', 10, '2 подтверждения', 'btc', 'bitcoin:', 0, 2, 10);
net('USDT | APTOS', 'USDT', 'Aptos', 1, '1 подтверждение', 'apt', 'aptos:', 0, 0.2, 1);
net('USDT | SUI', 'USDT', 'Sui', 1, '1 подтверждение', 'sui', 'sui:', 0, 0.2, 1);
net('USDT | NEAR', 'USDT', 'NEAR', 1, '1 подтверждение', 'near', 'near:', 0, 0.2, 1);
net('USDT | ALGO', 'USDT', 'Algorand', 1, '1 подтверждение', 'algo', 'algorand:', 0, 0.2, 1);
net('USDT | CELO', 'USDT', 'Celo', 1, '12 подтверждений', 'evm', 'ethereum:', 42220, 0.2, 1);
net('USDT | KAVA', 'USDT', 'Kava EVM', 1, '12 подтверждений', 'evm', 'ethereum:', 2222, 0.2, 1);
net('USDT | LINEA', 'USDT', 'Linea', 1, '12 подтверждений', 'evm', 'ethereum:', 59144, 0.5, 1);
net('USDT | ZKSYNC', 'USDT', 'zkSync Era', 1, '12 подтверждений', 'evm', 'ethereum:', 324, 0.5, 1);
net('USDT | SCROLL', 'USDT', 'Scroll', 1, '12 подтверждений', 'evm', 'ethereum:', 534352, 0.5, 1);
net('USDT | MANTLE', 'USDT', 'Mantle', 1, '12 подтверждений', 'evm', 'ethereum:', 5000, 0.5, 1);
net('USDT | BLAST', 'USDT', 'Blast', 1, '12 подтверждений', 'evm', 'ethereum:', 81457, 0.5, 1);
net('USDT | KAIA', 'USDT', 'Kaia', 1, '12 подтверждений', 'evm', 'ethereum:', 8217, 0.2, 1);
net('USDT | METIS', 'USDT', 'Metis', 1, '12 подтверждений', 'evm', 'ethereum:', 1088, 0.5, 1);

net('BTC', 'BTC', 'Bitcoin', 0.0001, '2 подтверждения', 'btc', 'bitcoin:', 0, 0.0002, 0.001);
net('ETH', 'ETH', 'Ethereum', 0.005, '12 подтверждений', 'evm', 'ethereum:', 1, 0.001, 0.01);
net('BNB', 'BNB', 'BNB Chain', 0.01, '15 подтверждений', 'evm', 'ethereum:', 56, 0.001, 0.02);
net('SOL', 'SOL', 'Solana', 0.01, '~1 подтверждение', 'sol', 'solana:', 0, 0.01, 0.02);
net('TRX', 'TRX', 'Tron', 1, '1 подтверждение', 'tron', 'tron:', 0, 1, 10);
net('XRP', 'XRP', 'XRP Ledger', 1, '1 подтверждение', 'xrp', 'ripple:', 0, 0.2, 1);
net('ADA', 'ADA', 'Cardano', 1, '15 подтверждений', 'ada', 'cardano:', 0, 1, 2);
net('DOGE', 'DOGE', 'Dogecoin', 5, '6 подтверждений', 'doge', 'dogecoin:', 0, 2, 5);
net('LTC', 'LTC', 'Litecoin', 0.001, '6 подтверждений', 'ltc', 'litecoin:', 0, 0.001, 0.002);
net('BCH', 'BCH', 'Bitcoin Cash', 0.001, '6 подтверждений', 'bch', 'bitcoincash:', 0, 0.0005, 0.002);
net('DASH', 'DASH', 'Dash', 0.01, '6 подтверждений', 'dash', 'dash:', 0, 0.001, 0.01);
net('ZEC', 'ZEC', 'Zcash', 0.01, '12 подтверждений', 'zec', 'zcash:', 0, 0.001, 0.01);
net('DOT', 'DOT', 'Polkadot', 0.5, '1 подтверждение', 'dot', 'polkadot:', 0, 0.1, 0.5);
net('KSM', 'KSM', 'Kusama', 0.1, '1 подтверждение', 'ksm', 'kusama:', 0, 0.05, 0.1);
net('ATOM', 'ATOM', 'Cosmos', 1, '1 подтверждение', 'atom', 'cosmos:', 0, 0.1, 1);
net('XLM', 'XLM', 'Stellar', 5, '1 подтверждение', 'xlm', 'stellar:', 0, 0.02, 5);
net('ALGO', 'ALGO', 'Algorand', 1, '1 подтверждение', 'algo', 'algorand:', 0, 0.1, 1);
net('NEAR', 'NEAR', 'NEAR', 1, '1 подтверждение', 'near', 'near:', 0, 0.1, 1);
net('APT', 'APT', 'Aptos', 0.5, '1 подтверждение', 'apt', 'aptos:', 0, 0.05, 0.5);
net('SUI', 'SUI', 'Sui', 1, '1 подтверждение', 'sui', 'sui:', 0, 0.1, 1);
net('HBAR', 'HBAR', 'Hedera', 5, '1 подтверждение', 'hbar', 'hedera:', 0, 0.5, 5);
net('ICP', 'ICP', 'Internet Computer', 0.5, '1 подтверждение', 'icp', 'icp:', 0, 0.05, 0.5);
net('FIL', 'FIL', 'Filecoin', 0.5, '12 подтверждений', 'fil', 'filecoin:', 0, 0.05, 0.5);
net('VET', 'VET', 'VeChain', 10, '12 подтверждений', 'evm', 'ethereum:', 0, 1, 10);
net('EOS', 'EOS', 'EOS', 1, '1 подтверждение', 'eos', 'eos:', 0, 0.2, 1);
net('XTZ', 'XTZ', 'Tezos', 1, '1 подтверждение', 'xtz', 'tezos:', 0, 0.2, 1);
net('INJ', 'INJ', 'Injective', 1, '1 подтверждение', 'inj', 'injective:', 0, 0.1, 1);
net('SEI', 'SEI', 'Sei', 1, '1 подтверждение', 'sei', 'sei:', 0, 0.1, 1);
net('ROSE', 'ROSE', 'Oasis', 1, '1 подтверждение', 'rose', 'oasis:', 0, 0.1, 1);
net('GLMR', 'GLMR', 'Moonbeam', 1, '12 подтверждений', 'evm', 'ethereum:', 1284, 0.1, 1);

const COINS = [];
for (const k in N) if (!COINS.includes(N[k].coin)) COINS.push(N[k].coin);

const netsOf = (coin) => Object.keys(N).filter((k) => N[k].coin === coin);

function qr(key, address) {
  const n = N[key] || {};
  const data = (n.scheme || '') + address + (n.scheme === 'ethereum:' && n.chain ? '@' + n.chain : '');
  return 'https://api.qrserver.com/v1/create-qr-code/?size=340x340&margin=0&ecc=M&data=' + encodeURIComponent(data);
}

module.exports = { NETWORKS: N, COINS, netsOf, qr };