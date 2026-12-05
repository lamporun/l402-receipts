import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnchor, makeAnchor } from "../src/anchor.js";
import { checkAnchorPq, checkPqBinding, makePqBinding, pqKeys, pqSignAnchor } from "../src/pq.js";
import { GENESIS } from "../src/receipt.js";
import { testKey } from "./helpers.js";

const seed = (n) => new Uint8Array(48).fill(n);

test("a key binding is signed by both keys and rejects tampering", () => {
	const key = testKey();
	const pq = pqKeys(seed(7));
	const b = makePqBinding({ issuer: key.issuer, secretKey: key.secretKey, pq, time: 1796400000 });
	assert.deepEqual(checkPqBinding(b, key.issuer), []);

	// Another issuer, another post-quantum key, or a broken signature fails.
	assert.notDeepEqual(checkPqBinding(b, testKey(2).issuer), []);
	const other = pqKeys(seed(8));
	assert.notDeepEqual(checkPqBinding({ ...b, pq_pub: Buffer.from(other.publicKey).toString("hex") }, key.issuer), []);
	const badPq = b.pq_sig.slice(0, -2) + (b.pq_sig.endsWith("00") ? "01" : "00");
	assert.deepEqual(checkPqBinding({ ...b, pq_sig: badPq }, key.issuer), ["bad post-quantum signature on the key binding"]);
});

test("an anchor's post-quantum signature verifies, and old checks still pass", () => {
	const key = testKey();
	const pq = pqKeys(seed(7));
	const b = makePqBinding({ issuer: key.issuer, secretKey: key.secretKey, pq, time: 1796400000 });
	const a = makeAnchor({ day: "2026-12-05", leaves: [{ id: "ab".repeat(32), event: 1 }], prev: GENESIS, issuer: key.issuer, secretKey: key.secretKey });
	const signed = { ...a, pq: pqSignAnchor(a, b, pq.secretKey) };

	assert.deepEqual(checkAnchorPq(signed, b), []);
	// The pq field is outside the anchor id, so a version 1 verifier is unaffected.
	assert.deepEqual(checkAnchor(signed, key.issuer), []);

	// The signature is bound to this anchor and this key binding.
	const otherAnchor = { ...signed, id: "cd".repeat(32) };
	assert.deepEqual(checkAnchorPq(otherAnchor, b), ["bad post-quantum signature on the anchor"]);
	assert.deepEqual(checkAnchorPq({ ...signed, pq: { ...signed.pq, key: "ef".repeat(32) } }, b), ["the anchor names another post-quantum key"]);
	assert.deepEqual(checkAnchorPq(a, b), ["the anchor has no post-quantum signature"]);
});
