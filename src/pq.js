// Post-quantum signatures for daily anchors, an optional extension of
// version 1.
//
// Receipts and anchors are signed with BIP-340 Schnorr on secp256k1, which a
// large enough quantum computer could forge. The issuer can also sign each
// anchor id with SLH-DSA-SHA2-128s (FIPS 205), a signature built only on
// SHA-256. Because an anchor is the Merkle root of a day's receipts, one such
// signature a day covers every receipt through its audit path.
//
// The post-quantum key is bound to the issuer key by a key binding: one
// document that both keys sign. Published on Nostr and timestamped in Bitcoin
// with OpenTimestamps, it shows that the binding existed at that time, so it
// stays trustworthy after the secp256k1 key no longer is.
//
// Old verifiers ignore the extra `pq` field: the anchor id does not cover it.

import { schnorr } from "@noble/curves/secp256k1.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { slh_dsa_sha2_128s as slh } from "@noble/post-quantum/slh-dsa.js";
import { canonicalHash } from "./canonical.js";

export const PQ_ALG = "slh-dsa-sha2-128s";
export const PQ_BINDING_VERSION = 1;

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * @typedef {object} PqBindingBody
 * @property {number} v
 * @property {"pq-key"} kind
 * @property {string} issuer the BIP-340 issuer key, hex
 * @property {string} alg "slh-dsa-sha2-128s"
 * @property {string} pq_pub the post-quantum public key, hex
 * @property {number} time unix seconds
 */

/** @typedef {PqBindingBody & { id: string, sig: string, pq_sig: string }} PqBinding */

/**
 * The post-quantum key pair derived from a 48-byte seed.
 * @param {Uint8Array} seed
 */
export function pqKeys(seed) {
	if (seed.length !== 48) throw new RangeError("the post-quantum seed must be 48 bytes");
	return slh.keygen(seed);
}

/** @param {PqBindingBody | PqBinding} b @returns {PqBindingBody} */
export function pqBindingBody(b) {
	return { v: b.v, kind: b.kind, issuer: b.issuer, alg: b.alg, pq_pub: b.pq_pub, time: b.time };
}

/**
 * Builds the key binding: the issuer key and the post-quantum key both sign
 * its id.
 * @param {{ issuer: string, secretKey: Uint8Array, pq: { publicKey: Uint8Array, secretKey: Uint8Array }, time: number }} p
 * @returns {PqBinding}
 */
export function makePqBinding({ issuer, secretKey, pq, time }) {
	/** @type {PqBindingBody} */
	const body = { v: PQ_BINDING_VERSION, kind: "pq-key", issuer, alg: PQ_ALG, pq_pub: bytesToHex(pq.publicKey), time };
	const id = canonicalHash(body);
	const msg = hexToBytes(id);
	return {
		...body,
		id,
		sig: bytesToHex(schnorr.sign(msg, secretKey)),
		pq_sig: bytesToHex(slh.sign(msg, pq.secretKey)),
	};
}

/**
 * Checks a key binding against the expected issuer. Returns the problems.
 * @param {PqBinding} b
 * @param {string} issuer
 * @returns {string[]}
 */
export function checkPqBinding(b, issuer) {
	if (!b || b.v !== PQ_BINDING_VERSION || b.kind !== "pq-key") return ["not a version 1 post-quantum key binding"];
	if (b.issuer !== issuer) return [`key binding of ${b.issuer}, expected ${issuer}`];
	if (b.alg !== PQ_ALG) return [`unsupported post-quantum algorithm ${b.alg}`];
	let id;
	try {
		id = canonicalHash(pqBindingBody(b));
	} catch (e) {
		return [`malformed key binding: ${/** @type {Error} */ (e).message}`];
	}
	if (id !== b.id) return ["key binding id does not match its contents"];
	const msg = hexToBytes(id);
	try {
		if (!schnorr.verify(hexToBytes(b.sig), msg, hexToBytes(issuer))) return ["bad issuer signature on the key binding"];
	} catch {
		return ["bad issuer signature on the key binding"];
	}
	try {
		if (!slh.verify(hexToBytes(b.pq_sig), msg, hexToBytes(b.pq_pub))) return ["bad post-quantum signature on the key binding"];
	} catch {
		return ["bad post-quantum signature on the key binding"];
	}
	return [];
}

/**
 * The `pq` field of an anchor: the post-quantum signature of its id.
 * @param {{ id: string }} anchor
 * @param {PqBinding} binding
 * @param {Uint8Array} pqSecretKey
 */
export function pqSignAnchor(anchor, binding, pqSecretKey) {
	return { alg: PQ_ALG, key: binding.id, sig: bytesToHex(slh.sign(hexToBytes(anchor.id), pqSecretKey)) };
}

/**
 * Checks an anchor's post-quantum signature with a key binding that has
 * already passed checkPqBinding. Returns the problems found.
 * @param {{ id: string, pq?: { alg: string, key: string, sig: string } }} anchor
 * @param {PqBinding} binding
 * @returns {string[]}
 */
export function checkAnchorPq(anchor, binding) {
	const pq = anchor.pq;
	if (!pq) return ["the anchor has no post-quantum signature"];
	if (pq.alg !== PQ_ALG) return [`unsupported post-quantum algorithm ${pq.alg}`];
	if (!HEX64.test(String(pq.key)) || pq.key !== binding.id) return ["the anchor names another post-quantum key"];
	try {
		if (!slh.verify(hexToBytes(pq.sig), hexToBytes(anchor.id), hexToBytes(binding.pq_pub))) return ["bad post-quantum signature on the anchor"];
	} catch {
		return ["bad post-quantum signature on the anchor"];
	}
	return [];
}

/**
 * The Nostr note that publishes a key binding: a kind 1 event by the issuer
 * key, tagged with the binding id ("x") like an anchor note.
 * @param {PqBinding} b
 * @param {string} url where the binding file is served
 * @param {string} seller e.g. lampo.run
 */
export function pqKeyNote(b, url, seller) {
	return {
		kind: 1,
		created_at: Math.floor(Date.now() / 1000),
		tags: [
			["t", "l402receipts"],
			["x", b.id],
			["r", url],
		],
		content:
			`${seller} post-quantum key for its usage receipts: ${b.alg} ${b.pq_pub}. ` +
			`From now on each daily anchor is also signed with it (FIPS 205, hash-based). ` +
			`This key binding is signed by the receipts key and by the post-quantum key: ${url}`,
	};
}
