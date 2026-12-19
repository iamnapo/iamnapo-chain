import { DatabaseSync } from "node:sqlite";

import Block from "./models/block.ts";
import Transaction from "./models/transaction.ts";

import type Blockchain from "./models/blockchain.ts";

type Message = { type: "chain"; data: Block[] } | { type: "transaction"; data: Transaction };

export default class Network {
	readonly #db: DatabaseSync;

	readonly #name: string;

	readonly #chain: Blockchain;

	readonly #log: (message: string) => void;

	#lastSeen = 0;

	constructor(path: string, name: string, chain: Blockchain, log: (message: string) => void) {
		this.#db = new DatabaseSync(path, { timeout: 5000 });
		this.#db.exec(
			"CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, sender TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL)",
		);
		this.#name = name;
		this.#chain = chain;
		this.#log = log;
	}

	broadcast({ type, data }: Message) {
		this.#db
			.prepare("INSERT INTO messages (sender, type, data) VALUES (?, ?, ?)")
			.run(this.#name, type, JSON.stringify(data));
	}

	// Peers are strangers: everything they send goes through the same validation as our own data, and is ignored if it fails
	// A node that just joined or restarted catches up here too, own messages included, since pending transactions aren't saved
	sync() {
		const messages = this.#db
			.prepare("SELECT id, sender, type, data FROM messages WHERE id > ? ORDER BY id")
			.all(this.#lastSeen);
		for (const { id, sender, type, data } of messages) {
			this.#lastSeen = Number(id);
			try {
				if (type === "transaction") {
					const tx = Transaction.from(JSON.parse(String(data)) as Transaction);
					this.#chain.addTransaction(tx);
					this.#log(`${String(sender)} sent ${tx.amount} coins to ${tx.toAddress}`);
				} else if (type === "chain") {
					const chain = (JSON.parse(String(data)) as Block[]).map((block) => Block.from(block));
					if (this.#chain.replaceChain(chain))
						this.#log(`${String(sender)} mined a block, the chain now has ${chain.length} blocks`);
				}
			} catch {
				// Invalid, or something we already have
			}
		}
	}

	[Symbol.dispose]() {
		this.#db.close();
	}
}
