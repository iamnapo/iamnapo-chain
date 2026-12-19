import { hash } from "node:crypto";

import Transaction from "./transaction.ts";

export default class Block {
	static from(data: Block) {
		for (const tx of data.transactions) Transaction.from(tx);
		return Object.setPrototypeOf(data, this.prototype) as Block;
	}

	nonce = 0;

	previousBlockHash: string;

	timestamp: number;

	transactions: Transaction[];

	hash: string;

	constructor(timestamp: number, transactions: Transaction[], previousBlockHash = "") {
		this.previousBlockHash = previousBlockHash;
		this.timestamp = timestamp;
		this.transactions = transactions;
		this.hash = this.calculateHash();
	}

	calculateHash() {
		return hash(
			"sha256",
			this.previousBlockHash + this.timestamp + JSON.stringify(this.transactions) + this.nonce,
			"base64",
		);
	}

	// Proof of work: try nonces until the hash starts with enough zeros. Finding one takes many tries, checking it takes one
	mineBlock(difficulty: number) {
		while (!this.hash.startsWith("0".repeat(difficulty))) {
			this.nonce += 1;
			this.hash = this.calculateHash();
		}
	}
}
