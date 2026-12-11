# Coalesce manifest reads for atlas editions

The sheet picker starts page and detail requests together. Let those calls share an outstanding read of the same edition. The catalog update subscriber can call `editionUpdated` after publication so new callers immediately start reading the published revision. Completed reads should release their slot.
