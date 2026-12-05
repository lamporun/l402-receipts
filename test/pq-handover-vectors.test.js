import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";

// Independent verify-side handover vectors (Correctover, 2026-12-05).
// Fixed seeds (sha512-derived from tagged strings); signatures deterministic
// (opt_rand = pk.seed, FIPS 205 pure mode) so any FIPS 205 SLH-DSA-SHA2-128s
// implementation must reproduce both the signature bytes and the expect field.
// Vector file manifest sha256: 36d898c3d5be355dd765e6577126810dd51a4737a12ea6f370648ac487a114ed (of vectors array).
const V = JSON.parse(readFileSync(new URL("./fixtures/slh-dsa-handover-vectors.json", import.meta.url), "utf8"));

test("handover vectors: binding/anchor signatures verify and negatives reject", () => {
	assert.equal(V.alg, "slh-dsa-sha2-128s");
	let pass = 0;
	for (const t of V.vectors) {
		const r = slh_dsa_sha2_128s.verify(
			new Uint8Array(Buffer.from(t.sig, "hex")),
			new Uint8Array(Buffer.from(t.msg, "hex")),
			new Uint8Array(Buffer.from(t.pk, "hex")),
		);
		assert.equal(r, t.expect, `${t.id} must ${t.expect ? "verify" : "reject"}`);
		pass++;
	}
	assert.equal(pass, V.vectors.length);
});

test("handover vectors: deterministic re-sign is byte-identical (replay property)", () => {
	// vec-6 proves determinism; re-derive the signature here to guard against
	// accidental hedged-signature drift breaking recorded vectors.
	const t = V.vectors.find((v) => v.id === "vec-6-deterministic-replay");
	const seed = new Uint8Array(
		createHash("sha512").update("correctover-handover-v1:seed-A").digest().subarray(0, 48),
	);
	const { secretKey } = slh_dsa_sha2_128s.keygen(seed);
	const msg = new Uint8Array(Buffer.from(t.msg, "hex"));
	const sig = slh_dsa_sha2_128s.sign(msg, secretKey, { extraEntropy: false });
	assert.equal(Buffer.from(sig).toString("hex"), t.sig);
});
