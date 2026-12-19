import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { DIFFICULTY, MINING_REWARD } from "../src/models/blockchain.ts";
import { Blockchain, Transaction, Wallet } from "../src/models/index.ts";
import Network from "../src/network.ts";

const me = new Wallet();
const friend = new Wallet();
const GENESIS_ADDRESS = new Wallet().address;

const signed = (amount: number, to = friend.address) => {
	const tx = new Transaction(me.address, to, amount);
	tx.signTransaction(me);
	return tx;
};

const funded = (file?: string) => {
	const chain = new Blockchain(GENESIS_ADDRESS, file);
	chain.minePendingTransactions(me.address);
	return chain;
};

void test("the genesis block starts my wallet with 100 coins and cannot be edited", () => {
	const chain = new Blockchain(GENESIS_ADDRESS);
	assert.equal(chain.getBalanceOfAddress(GENESIS_ADDRESS), 100);
	assert.ok(chain.isChainValid());

	chain.chain[0]!.transactions[0]!.amount = 1e9;
	assert.equal(chain.isChainValid(), false);
});

void test("wallet restores from its private key and keeps it out of JSON", () => {
	assert.equal(Wallet.fromPrivateKey(me.exportPrivateKey()).address, me.address);
	assert.ok(!JSON.stringify(me).includes(me.exportPrivateKey()));
});

void test("only checksummed addresses are valid", () => {
	assert.ok(Wallet.isValidAddress(me.address));
	const typo = me.address.slice(0, -1) + (me.address.endsWith("0") ? "1" : "0");
	for (const address of ["address1", "", null, 42, typo, me.publicKey, me.address.toUpperCase(), `${me.address}0`]) {
		assert.ok(!Wallet.isValidAddress(address), String(address));
	}
});

void test("signature does not carry over to an edited transaction", () => {
	const tx = signed(50);
	assert.ok(tx.isValid());
	const edits: Partial<Transaction>[] = [{ amount: 150 }, { toAddress: me.address }, { timestamp: tx.timestamp + 1 }];
	for (const edit of edits) {
		assert.ok(!Object.assign(new Transaction(me.address, friend.address, 50), tx, edit).isValid());
	}
});

void test("a transaction must carry the public key behind its sending address", () => {
	const thief = new Wallet();
	const tx = new Transaction(me.address, thief.address, 10);
	Object.assign(tx, { publicKey: thief.publicKey, signature: thief.sign(tx.calculateHash()) });
	assert.ok(!tx.isValid());
});

void test("cannot sign for another wallet", () => {
	assert.throws(() => new Transaction(friend.address, me.address, 1).signTransaction(me), /other wallets/);
});

void test("rejects overspending, including pending transactions", () => {
	const chain = funded();
	assert.throws(() => chain.addTransaction(signed(MINING_REWARD + 1)), /Not enough balance/);
	chain.addTransaction(signed(60));
	assert.throws(() => chain.addTransaction(signed(50)), /Not enough balance/);
});

void test("rejects bad amounts, recipients, signatures and fake rewards", () => {
	const chain = funded();
	for (const amount of [Number.NaN, 0, -1, 1.5]) assert.throws(() => chain.addTransaction(signed(amount)), /amount/);
	assert.throws(() => chain.addTransaction(signed(1, "address1")), /recipient/);
	assert.throws(() => chain.addTransaction(new Transaction(me.address, friend.address, 1)), /signature/);
	assert.throws(() => chain.addTransaction(new Transaction(null, me.address, 1)), /signature/);
	assert.throws(() => chain.minePendingTransactions("address1"), /reward address/);
});

void test("rejects replaying a signed transaction", () => {
	const chain = funded();
	const tx = signed(10);
	chain.addTransaction(tx);
	assert.throws(() => chain.addTransaction(tx), /already exists/);
	chain.minePendingTransactions(me.address);
	assert.throws(() => chain.addTransaction(Object.assign(new Transaction(null, "", 0), tx)), /already exists/);
});

void test("detects tampering even after rehashing a block", () => {
	const chain = funded();
	chain.addTransaction(signed(10));
	chain.minePendingTransactions(me.address);
	assert.ok(chain.isChainValid());

	const [block] = chain.chain.slice(-1);
	block!.transactions[0]!.amount = 90;
	block!.hash = block!.calculateHash();
	assert.equal(chain.isChainValid(), false);
});

void test("detects a re-mined block that breaks the ledger rules", () => {
	const chain = funded();
	const block = chain.chain[1]!;
	block.transactions[0]!.amount = 1e9;
	block.hash = block.calculateHash();
	block.mineBlock(DIFFICULTY);
	assert.equal(chain.isChainValid(), false);
	assert.throws(() => chain.addTransaction(signed(1)), /Invalid mining reward/);
});

void test("unsigned transaction makes the chain invalid instead of throwing", () => {
	const chain = funded();
	chain.addTransaction(signed(10));
	chain.minePendingTransactions(me.address);
	delete chain.chain[2]!.transactions[0]!.signature;
	assert.equal(chain.isChainValid(), false);
});

void test("persists mined blocks and refuses to load a tampered database", () => {
	using dir = mkdtempDisposableSync(path.join(tmpdir(), "iamnapo-chain-"));
	const file = path.join(dir.path, "chain.db");
	{
		using chain = funded(file);
		chain.addTransaction(signed(10));
		chain.minePendingTransactions(me.address);
	}

	{
		using chain = new Blockchain(GENESIS_ADDRESS, file);
		assert.equal(chain.chain.length, 3);
		assert.equal(chain.getBalanceOfAddress(friend.address), 10);
		assert.ok(chain.isChainValid());
	}

	{
		using db = new DatabaseSync(file);
		db.exec("UPDATE blocks SET data = replace(data, '\"amount\":10,', '\"amount\":90,')");
	}

	assert.throws(() => new Blockchain(GENESIS_ADDRESS, file), /tampered/);
});

void test("adopts only a longer valid chain, and drops pending transactions it already has", () => {
	const chain = funded();
	const longer = funded();
	const tx = signed(10);
	chain.addTransaction(tx);
	longer.addTransaction(tx);
	longer.minePendingTransactions(me.address);

	assert.equal(chain.replaceChain(funded().chain), false);
	assert.ok(chain.replaceChain(longer.chain));
	assert.equal(chain.chain.length, 3);
	assert.deepEqual(chain.pendingTransactions, []);

	const forged = funded();
	forged.minePendingTransactions(me.address);
	forged.minePendingTransactions(me.address);
	forged.chain[1]!.transactions[0]!.amount = 1e9;
	assert.throws(() => chain.replaceChain(forged.chain), /tampered/);
	assert.equal(chain.chain.length, 3);
});

void test("puts transactions back into pending when a longer chain orphans their block", () => {
	const chain = funded();
	chain.addTransaction(signed(10));
	chain.minePendingTransactions(me.address);
	const longer = funded();
	longer.minePendingTransactions(me.address);
	longer.minePendingTransactions(me.address);

	assert.ok(chain.replaceChain(longer.chain));
	assert.equal(chain.pendingTransactions.length, 1);
});

void test("two nodes share transactions and mined blocks through the network", () => {
	using dir = mkdtempDisposableSync(path.join(tmpdir(), "iamnapo-chain-"));
	const file = path.join(dir.path, "network.db");
	using alice = new Blockchain(GENESIS_ADDRESS);
	using bob = new Blockchain(GENESIS_ADDRESS);
	const log: string[] = [];
	using aliceNetwork = new Network(file, "alice", alice, (message) => {
		log.push(message);
	});
	using bobNetwork = new Network(file, "bob", bob, (message) => {
		log.push(message);
	});

	alice.minePendingTransactions(me.address);
	aliceNetwork.broadcast({ type: "chain", data: alice.chain });
	bobNetwork.sync();
	assert.equal(bob.chain.length, 2);

	const tx = signed(10);
	bob.addTransaction(tx);
	bobNetwork.broadcast({ type: "transaction", data: tx });
	aliceNetwork.sync();
	assert.equal(alice.pendingTransactions.length, 1);
	assert.equal(log.length, 2);

	// A late joiner catches up on its own
	using carol = new Blockchain(GENESIS_ADDRESS);
	using carolNetwork = new Network(file, "carol", carol, (message) => {
		log.push(message);
	});
	carolNetwork.sync();
	assert.equal(carol.chain.length, 2);
	assert.equal(carol.pendingTransactions.length, 1);

	// A restarted node gets its own unmined transactions back
	using restartedBob = new Blockchain(GENESIS_ADDRESS);
	using restartedBobNetwork = new Network(file, "bob", restartedBob, (message) => {
		log.push(message);
	});
	restartedBobNetwork.sync();
	assert.equal(restartedBob.pendingTransactions.length, 1);
});
