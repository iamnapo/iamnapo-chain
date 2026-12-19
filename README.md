# iamnapo-chain

> A minimum-effort implementation of a blockchain, in Node.js.

[![build](https://badges.iamnapo.me/ci/iamnapo/iamnapo-chain)](https://github.com/iamnapo/iamnapo-chain/actions) [![style](https://badges.iamnapo.me/style)](https://iamnapo.me)

A real (if tiny) cryptocurrency in a few hundred lines with no dependencies: wallets, signed transactions, proof-of-work mining, and nodes that agree on a single history.

## Try it

Requires [Node.js](https://nodejs.org/) >= 26 and [pnpm](https://pnpm.io/).

1. Run `pnpm i`, then start two nodes, each in its own terminal: `pnpm start me` and `pnpm start friend`.
2. In `friend`, run `address` and copy the address.
3. In `me`, run `send <friend's address> 10`. The transaction is now pending, and both nodes have it.
4. In `friend`, run `mine`. This puts the pending transaction in a new block, along with a 100-coin reward for the miner.
5. Run `balance` in both: `me` has 90 (the genesis block gave it 100), and `friend` has 110.

Each node keeps its own wallet and copy of the chain in `nodes/<name>/`. The nodes talk through a shared file, `nodes/network.db`. Type `help` in a node to list its commands, and delete `nodes/` to start over.

## How it works

Read the code in this order. Each file builds on the one before it:

1. [`wallet.ts`](src/models/wallet.ts) holds a key pair. Your address is a hash of your public key, and you sign with your private key, so only you can spend your coins.
2. [`transaction.ts`](src/models/transaction.ts) says "send _amount_ from _A_ to _B_". The sender signs its hash, so changing any field breaks the signature.
3. [`block.ts`](src/models/block.ts) is a batch of transactions plus the hash of the previous block. Mining tries nonces until the block's hash starts with enough zeros (proof of work). Editing an old block changes its hash, which breaks every block after it.
4. [`blockchain.ts`](src/models/blockchain.ts) holds the rules. A chain starts from a hardcoded genesis block. A transaction is accepted only if its signature is valid, it hasn't been seen before, and the sender can afford it. Miners earn new coins. When nodes disagree, the longest valid chain wins.
5. [`network.ts`](src/network.ts) is how nodes share transactions and blocks. Everything a peer sends is validated before it's accepted.
6. [`iamnapo-chain.ts`](iamnapo-chain.ts) is the command line that ties it all together.

Then read [the tests](test/blockchain.test.ts). Most of them are an attack (overspending, replaying a transaction, tampering with a block) and show how the rules stop it.

### What's simplified

- **Balances, not coins:** the chain tracks how much each address has (like Ethereum). Bitcoin instead tracks individual unspent outputs (UTXOs).
- **Fixed difficulty:** real chains adjust it so blocks come at a steady rate, and they compare chains by total work rather than by length.
- **No fees:** miners earn only the block reward.
- **One-computer network:** a shared SQLite file stands in for peer-to-peer connections.

## License

MIT © [Napoleon-Christos Oikonomou](https://iamnapo.me)
