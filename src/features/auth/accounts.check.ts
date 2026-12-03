// node src/features/auth/accounts.check.ts (the server side: server/api/server.check.ts)
import assert from "node:assert/strict";
import { passwordProblem, shownName, signUpProblem } from "./accounts.ts";

assert.equal(signUpProblem("ab", "password1", "password1"), "The username must be 3–32 characters long");
assert.equal(signUpProblem("bad name", "password1", "password1"), "The username may contain letters, digits, dot, dash and underscore");
assert.equal(signUpProblem("Márk_01", "short", "short"), "The password must be at least 8 characters long");
assert.equal(signUpProblem("mark", "password1", "password2"), "The two passwords do not match");
assert.equal(signUpProblem("mark", "password1", "password1"), null);

// Profile name and new passwords.
assert.equal(shownName({ username: "Mark" }), "Mark");
assert.equal(shownName({ username: "Mark", displayName: "  " }), "Mark");
assert.equal(shownName({ username: "Mark", displayName: "Márk B." }), "Márk B.");
assert.equal(passwordProblem("newpass12", "newpass12"), null);
assert.equal(passwordProblem("newpass12", "newpass13"), "The two passwords do not match");

console.log("accounts ok");
