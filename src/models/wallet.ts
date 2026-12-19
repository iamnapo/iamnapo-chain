import {
	createPrivateKey,
	createPublicKey,
	generateKeyPairSync,
	hash,
	sign,
	verify,
	type KeyObject,
} from "node:crypto";

const CURVE = { asymmetricKeyType: "ec", namedCurve: "secp256k1" } as const;

// An address is a short hash of the public key plus a checksum, so a mistyped address is rejected instead of burning coins
const checksum = (payload: string) => hash("sha256", payload).slice(0, 8);
const toAddress = (publicKey: string) => {
	const payload = hash("sha256", publicKey).slice(0, 40);
	return payload + checksum(payload);
};

export default class Wallet {
	static fromPrivateKey(privateKey: string) {
		return new this(createPrivateKey({ key: Uint8Array.fromHex(privateKey), format: "raw-private", ...CURVE }));
	}

	static isValidAddress(address: unknown): address is string {
		if (typeof address !== "string" || !/^[\da-f]{48}$/.test(address)) return false;
		return checksum(address.slice(0, 40)) === address.slice(40);
	}

	// A transaction carries its sender’s public key, which must hash to the sending address
	static verify(address: string | null, publicKey: string | undefined, data: string, signature: string | undefined) {
		if (address === null || publicKey === undefined || signature === undefined) return false;
		try {
			const key = createPublicKey({ key: Uint8Array.fromHex(publicKey), format: "raw-public", ...CURVE });
			return toAddress(publicKey) === address && verify("sha256", data, key, Uint8Array.fromHex(signature));
		} catch {
			return false; // malformed public key or signature
		}
	}

	readonly #privateKey: KeyObject;

	readonly publicKey: string;

	readonly address: string;

	constructor(privateKey = generateKeyPairSync("ec", { namedCurve: CURVE.namedCurve }).privateKey) {
		this.#privateKey = privateKey;
		this.publicKey = createPublicKey(privateKey).export({ format: "raw-public", type: "compressed" }).toHex();
		this.address = toAddress(this.publicKey);
	}

	exportPrivateKey() {
		return this.#privateKey.export({ format: "raw-private" }).toHex();
	}

	sign(data: string) {
		return sign("sha256", data, this.#privateKey).toHex();
	}
}
