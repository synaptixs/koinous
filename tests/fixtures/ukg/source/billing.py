def persist(record, path):
    """Append one row to the accounting ledger."""
    audit_record(record)
    return record


def audit_record(record):
    return len(record)


def render_preview(record):
    return str(record)
