using System;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Acme.Docs;

public sealed record CreateDocumentRequest(string Title, string Body);

public sealed record UpdateBodyRequest(string Body);

[ApiController]
[Authorize]
[Route("api/documents")]
public sealed class DocumentsController : ControllerBase
{
    private readonly DocumentRepository _repo;
    private readonly ICurrentUser _currentUser;

    public DocumentsController(DocumentRepository repo, ICurrentUser currentUser)
    {
        _repo = repo;
        _currentUser = currentUser;
    }

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] int limit = 50)
    {
        var docs = await _repo.ListForOwnerAsync(_currentUser.UserId, Math.Clamp(limit, 1, 200));
        return Ok(docs);
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id)
    {
        var doc = await _repo.GetAsync(id);
        if (doc is null || doc.OwnerId != _currentUser.UserId)
        {
            return NotFound();
        }
        return Ok(doc);
    }

    [HttpPost]
    public async Task<IActionResult> Create(CreateDocumentRequest request)
    {
        var doc = await _repo.CreateAsync(_currentUser.UserId, request.Title, request.Body);
        return CreatedAtAction(nameof(Get), new { id = doc.Id }, doc);
    }

    [HttpPut("{id:guid}/body")]
    public async Task<IActionResult> UpdateBody(Guid id, UpdateBodyRequest request)
    {
        var doc = await _repo.GetAsync(id);
        if (doc is null || doc.OwnerId != _currentUser.UserId)
        {
            return NotFound();
        }
        await _repo.UpdateBodyAsync(id, request.Body);
        return NoContent();
    }

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id)
    {
        var doc = await _repo.GetAsync(id);
        if (doc is null || doc.OwnerId != _currentUser.UserId)
        {
            return NotFound();
        }
        await _repo.DeleteAsync(id);
        return NoContent();
    }
}
