import { DatabaseSync } from "node:sqlite";

import Block from "./block.ts";
import Transaction from "./transaction.ts";
import Wallet from "./wallet.ts";

export const DIFFICULTY = 2;
export const MINING_REWARD = 100;

type Ledger = { balances: Map<string, number>; seen: Set<string> };

const applyTransaction = ({ balances, seen }: Ledger, tx: Transaction, isReward = false) => {
	const { fromAddress, toAddress, amount } = tx;
	if (!Wallet.isValidAddress(toAddress)) throw new Error("Invalid recipient address");
	if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Transaction amount should be a positive integer");

	if (isReward) {
		if (fromAddress !== null || amount !== MINING_REWARD) throw new Error("Invalid mining reward");
	} else {
		const id = tx.calculateHash();
		if (fromAddress === null || !tx.isValid()) throw new Error("Invalid transaction signature");
		if (seen.has(id)) throw new Error("Transaction already exists");
		const balance = balances.get(fromAddress) ?? 0;
		if (balance < amount) throw new Error("Not enough balance");
		seen.add(id);
		balances.set(fromAddress, balance - amount);
	}

	balances.set(toAddress, (balances.get(toAddress) ?? 0) + amount);
};

export default class Blockchain {
	readonly #db: DatabaseSync;

	// The wallet the genesis block gives 100 coins to; chains with different genesis wallets can't sync
	readonly #genesisAddress: string;

	chain: Block[];

	pendingTransactions: Transaction[] = [];

	constructor(genesisAddress: string, path = ":memory:") {
		this.#genesisAddress = genesisAddress;
		this.chain = [this.createGenesisBlock()];
		this.#db = new DatabaseSync(path);
		this.#db.exec("CREATE TABLE IF NOT EXISTS blocks (height INTEGER PRIMARY KEY, data TEXT NOT NULL)");
		for (const { data } of this.#db.prepare("SELECT data FROM blocks ORDER BY height").all()) {
			this.chain.push(Block.from(JSON.parse(String(data)) as Block));
		}

		// Like a node, refuse to start from a tampered or corrupted chain
		this.#replay();
	}

	// Re-validates every block from the genesis, like a node does on sync, and returns the resulting ledger
	#replay(chain = this.chain) {
		const genesis = this.createGenesisBlock();
		if (JSON.stringify(genesis) !== JSON.stringify(chain[0])) throw new Error("Invalid genesis block");

		// The genesis block is hardcoded (and was just compared as a whole), so its allocation is credited as-is
		const ledger: Ledger = { balances: new Map(), seen: new Set() };
		for (const { toAddress, amount } of genesis.transactions) {
			ledger.balances.set(toAddress, (ledger.balances.get(toAddress) ?? 0) + amount);
		}

		for (const [i, block] of chain.entries().drop(1)) {
			if (block.previousBlockHash !== chain[i - 1]?.hash)
				throw new Error(`Block ${i} is not linked to the previous one`);
			if (block.hash !== block.calculateHash()) throw new Error(`Block ${i} was tampered with`);
			if (!block.hash.startsWith("0".repeat(DIFFICULTY))) throw new Error(`Block ${i} was not mined`);
			// Every block ends with its miner's reward
			for (const [j, tx] of block.transactions.entries())
				applyTransaction(ledger, tx, j === block.transactions.length - 1);
		}

		return ledger;
	}

	[Symbol.dispose]() {
		this.#db.close();
	}

	createGenesisBlock() {
		const timestamp = Date.parse("1994-03-23");
		return new Block(timestamp, [new Transaction(null, this.#genesisAddress, 100, timestamp)], "0");
	}

	getLatestBlock() {
		return this.chain.at(-1);
	}

	minePendingTransactions(miningRewardAddress: string) {
		if (!Wallet.isValidAddress(miningRewardAddress)) throw new Error("Invalid mining reward address");

		// The miner pays itself the reward: new coins come into existence only this way
		const rewardTx = new Transaction(null, miningRewardAddress, MINING_REWARD);
		const block = new Block(Date.now(), [...this.pendingTransactions, rewardTx], this.getLatestBlock()?.hash);
		block.mineBlock(DIFFICULTY);

		this.#db.prepare("INSERT INTO blocks (height, data) VALUES (?, ?)").run(this.chain.length, JSON.stringify(block));
		this.chain.push(block);

		this.pendingTransactions = [];
		return block;
	}

	// Checked against the balances after the chain and every pending transaction, so the same coins can't be spent twice
	addTransaction(transaction: Transaction) {
		const ledger = this.#replay();
		for (const tx of this.pendingTransactions) applyTransaction(ledger, tx);
		applyTransaction(ledger, transaction);

		this.pendingTransactions.push(transaction);
	}

	// Consensus: a longer valid chain (the one with the most mining work) replaces ours, so all nodes converge on one history
	replaceChain(chain: Block[]) {
		if (chain.length <= this.chain.length) return false;
		const ledger = this.#replay(chain);

		this.#db.exec("BEGIN");
		try {
			this.#db.exec("DELETE FROM blocks");
			const insert = this.#db.prepare("INSERT INTO blocks (height, data) VALUES (?, ?)");
			for (const [height, block] of chain.entries().drop(1)) insert.run(height, JSON.stringify(block));
			this.#db.exec("COMMIT");
		} catch (error) {
			this.#db.exec("ROLLBACK");
			throw error;
		}

		// Transactions in our old blocks (which the new chain may have dropped) and our pending ones go back to pending,
		// unless the new chain already has them or they are now invalid (rewards and genesis coins never pass this check)
		this.pendingTransactions = [
			...this.chain.flatMap((block) => block.transactions),
			...this.pendingTransactions,
		].filter((tx) => {
			try {
				applyTransaction(ledger, tx);
				return true;
			} catch {
				return false;
			}
		});
		this.chain = chain;
		return true;
	}

	getBalanceOfAddress(address: string) {
		let balance = 0;
		for (const { fromAddress, toAddress, amount } of this.chain.values().flatMap((block) => block.transactions)) {
			if (fromAddress === address) balance -= amount;
			if (toAddress === address) balance += amount;
		}

		return balance;
	}

	isChainValid() {
		try {
			this.#replay();
			return true;
		} catch {
			return false;
		}
	}
}
