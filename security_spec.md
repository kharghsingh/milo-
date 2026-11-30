# MILO Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. `/users/{userId}` can only be read or written by the authenticated user whose `request.auth.uid == userId` with a verified email (`request.auth.token.email_verified == true`), with immutable `uid` and `createdAt`, and server-enforced `request.time`.
2. `/users/{userId}/private/info` isolates PII (`email`) from profile documents and requires parent `/users/{userId}` existence (`exists(...)`).
3. `/users/{userId}/workspaceItems/{itemId}` strictly requires `isOwner(userId)`, verified email, parent `/users/{userId}` existence, bounded strings and tag list (`size() <= 10`), immutable `uid`, `sourceType`, `externalId`, `createdAt`, and list enforcement (`existing().uid == request.auth.uid`).

## 2. Dirty Dozen Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. Unauthenticated read of `/users/u1`
2. Unverified email write (`email_verified: false`) to `/users/u1`
3. Identity spoofing: user `u2` creating `/users/u1` or setting `uid: "u1"` on `/users/u2`
4. Shadow field injection: adding `isAdmin: true` to `/users/u1`
5. ID poisoning: creating `/users/{1500-char-string}` or invalid punctuation ID `/users/foo$bar`
6. PII blanket read/list: user `u2` attempting `get` or `list` on `/users/u1/private/info`
7. Orphaned subcollection write: creating `/users/u1/workspaceItems/item1` before `/users/u1` exists
8. Timestamp spoofing: client sending `createdAt` or `updatedAt != request.time`
9. Immutable field mutation: updating `uid`, `sourceType`, `externalId`, or `createdAt` on an existing `workspaceItem`
10. Value poisoning: setting `title` > 200 chars or `sourceType: "arbitrary"`
11. Unbounded array attack: setting `tags` with 11+ items or non-string first element
12. Cross-user list scraping: user `u2` listing `/users/u1/workspaceItems`
