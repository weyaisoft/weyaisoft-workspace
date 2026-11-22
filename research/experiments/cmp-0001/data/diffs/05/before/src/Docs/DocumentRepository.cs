using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Threading.Tasks;
using Dapper;

namespace Acme.Docs;

public sealed record Document(Guid Id, Guid OwnerId, string Title, string Body, DateTime CreatedAt, DateTime UpdatedAt);

public sealed class DocumentRepository
{
    private const string Columns = "id, owner_id AS OwnerId, title, body, created_at AS CreatedAt, updated_at AS UpdatedAt";

    private readonly IDbConnection _db;

    public DocumentRepository(IDbConnection db)
    {
        _db = db;
    }

    public Task<Document?> GetAsync(Guid id)
    {
        return _db.QuerySingleOrDefaultAsync<Document?>(
            $"SELECT {Columns} FROM documents WHERE id = @id",
            new { id });
    }

    public async Task<IReadOnlyList<Document>> ListForOwnerAsync(Guid ownerId, int limit)
    {
        var rows = await _db.QueryAsync<Document>(
            $"SELECT {Columns} FROM documents WHERE owner_id = @ownerId ORDER BY updated_at DESC LIMIT @limit",
            new { ownerId, limit });
        return rows.ToList();
    }

    public Task<Document> CreateAsync(Guid ownerId, string title, string body)
    {
        return _db.QuerySingleAsync<Document>(
            $"INSERT INTO documents (owner_id, title, body) VALUES (@ownerId, @title, @body) RETURNING {Columns}",
            new { ownerId, title, body });
    }

    public async Task<bool> UpdateBodyAsync(Guid id, string body)
    {
        var affected = await _db.ExecuteAsync(
            "UPDATE documents SET body = @body, updated_at = now() WHERE id = @id",
            new { id, body });
        return affected == 1;
    }

    public async Task<bool> DeleteAsync(Guid id)
    {
        var affected = await _db.ExecuteAsync("DELETE FROM documents WHERE id = @id", new { id });
        return affected == 1;
    }
}
