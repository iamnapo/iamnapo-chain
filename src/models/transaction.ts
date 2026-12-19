import { hash } from "node:crypto";

import Wallet from "./wallet.ts";

export default class Transaction {
	static from(data: Transaction) {
		return Object.setPrototypeOf(data, this.prototype) as Transaction;
	}

	publicKey?: string;

	signature?: string;

	fromAddress: string | null;

	toAddress: string;

	amount: number;

	timestamp: number;

	constructor(fromAddress: string | null, toAddress: string, amount: number, timestamp = Date.now()) {
		this.fromAddress = fromAddress;
		this.toAddress = toAddress;
		this.amount = amount;
		this.timestamp = timestamp;
	}

	calculateHash() {
		return hash("sha256", JSON.stringify([this.fromAddress, this.toAddress, this.amount, this.timestamp]));
	}

	signTransaction(wallet: Wallet) {
		if (wallet.address !== this.fromAddress) throw new Error("You cannot sign transactions for other wallets");
		this.publicKey = wallet.publicKey;
		this.signature = wallet.sign(this.calculateHash());
	}

	isValid() {
		return Wallet.verify(this.fromAddress, this.publicKey, this.calculateHash(), this.signature);
	}
}
