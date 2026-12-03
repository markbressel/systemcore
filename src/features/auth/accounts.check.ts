// node src/features/auth/accounts.check.ts
import assert from "node:assert/strict";
import { checkLogin, createAccount, passwordProblem, remember, rememberedAccount, shownName, signUpProblem } from "./accounts.ts";

assert.equal(signUpProblem([], "ab", "password1", "password1"), "The username must be 3–32 characters long");
assert.equal(signUpProblem([], "bad name", "password1", "password1"), "The username may contain letters, digits, dot, dash and underscore");
assert.equal(signUpProblem([], "Márk_01", "short", "short"), "The password must be at least 8 characters long");
assert.equal(signUpProblem([], "mark", "password1", "password2"), "The two passwords do not match");
assert.equal(signUpProblem([], "mark", "password1", "password1"), null);

const mark = await createAccount("  Mark ", "password1");
assert.equal(mark.username, "Mark");
assert.notEqual(mark.hash, "password1");
assert.equal(signUpProblem([mark], "mark", "password1", "password1"), "This username is already taken");

assert.equal(await checkLogin([mark], "MARK", "password1"), mark);
assert.equal(await checkLogin([mark], "mark", "password2"), null);
assert.equal(await checkLogin([mark], "nobody", "password1"), null);

// A remembered login works until the password changes.
assert.equal(rememberedAccount([mark], remember(mark)), mark);
assert.equal(rememberedAccount([mark], { username: "Mark", hash: "00" }), null);
assert.equal(rememberedAccount([mark], null), null);

// Same password, different salt: different hash.
assert.notEqual((await createAccount("other", "password1")).hash, mark.hash);

// Profile name and new passwords.
assert.equal(shownName(mark), "Mark");
assert.equal(shownName({ ...mark, displayName: "  " }), "Mark");
assert.equal(shownName({ ...mark, displayName: "Márk B." }), "Márk B.");
assert.equal(typeof mark.createdAt, "number");
assert.equal(passwordProblem("newpass12", "newpass12"), null);
assert.equal(passwordProblem("newpass12", "newpass13"), "The two passwords do not match");

console.log("accounts ok");
