# Document sharing with read/edit permissions

Lets document owners share a document with other users.

- Migration `V8` adds `document_shares` (document, user, `read`/`edit` permission, who granted it); shares are removed when the document is deleted.
- `DocumentRepository.GetAccessAsync` resolves a user's access level (owner, edit, read or none) in one query, and `ListAccessibleAsync` returns owned and shared documents.
- Controller: reading needs any access, editing the body needs edit or owner, deleting stays owner-only. New `POST /api/documents/{id}/shares` endpoint grants or updates a share.
