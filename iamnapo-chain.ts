import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

import { Blockchain, Transaction, Wallet } from "./src/models/index.ts";
import Network from "./src/network.ts";

const name = process.argv[2] ?? "";
if (!/^[\da-z-]+$/i.test(name)) {
	throw new Error("Usage: pnpm start <node name>, e.g. `pnpm start me` and `pnpm start friend` in two terminals");
}

const HELP = `Commands:
  address                  show your wallet address (share it to get paid)
  balance [address]        show a balance (yours by default)
  send <address> <amount>  send coins, signed with your wallet
  mine                     mine the pending transactions into a block (and earn the reward)
  chain                    show the blocks
  exit`;

// Each node has its own wallet (created on its first run) and its own copy of the chain
const loadWallet = (node: string) => {
	mkdirSync(`nodes/${node}`, { recursive: true });
	const keyFile = `nodes/${node}/wallet.key`;
	if (!existsSync(keyFile)) writeFileSync(keyFile, new Wallet().exportPrivateKey(), { flag: "wx", mode: 0o600 });
	return Wallet.fromPrivateKey(readFileSync(keyFile, "utf8"));
};

const wallet = loadWallet(name);
// Whoever runs the `me` node gets the genesis coins, so each clone starts its own chain
using chain = new Blockchain(loadWallet("me").address, `nodes/${name}/chain.db`);

const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: `${name}> ` });
using network = new Network("nodes/network.db", name, chain, (message) => {
	console.log(`\n${message}`);
	rl.prompt(true);
});
using _syncing = setInterval(() => network.sync(), 500);

console.log(`Your address: ${wallet.address}`);
console.log(`Your balance: ${chain.getBalanceOfAddress(wallet.address)} (the chain has ${chain.chain.length} blocks)`);
console.log(HELP);
rl.prompt();

for await (const line of rl) {
	const [command, ...args] = line.trim().split(/\s+/);
	if (command === "exit") break;
	try {
		switch (command) {
			case "address": {
				console.log(wallet.address);
				break;
			}

			case "balance": {
				console.log(chain.getBalanceOfAddress(args[0] ?? wallet.address));
				break;
			}

			case "send": {
				const tx = new Transaction(wallet.address, args[0] ?? "", Number(args[1]));
				tx.signTransaction(wallet);
				chain.addTransaction(tx);
				network.broadcast({ type: "transaction", data: tx });
				console.log("Sent! It’s pending until someone mines a block");
				break;
			}

			case "mine": {
				const block = chain.minePendingTransactions(wallet.address);
				network.broadcast({ type: "chain", data: chain.chain });
				console.log(`Mined block #${chain.chain.length - 1} (nonce ${block.nonce}): ${block.hash}`);
				break;
			}

			case "chain": {
				for (const [height, block] of chain.chain.entries()) {
					console.log(`#${height} ${block.hash} (${block.transactions.length} transactions)`);
				}

				break;
			}

			case "": {
				break;
			}

			default: {
				console.log(HELP);
			}
		}
	} catch (error) {
		console.log(`Error: ${Error.isError(error) ? error.message : String(error)}`);
	}

	rl.prompt();
}
