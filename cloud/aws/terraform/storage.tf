locals {
  # Bucket names are global, so the account id keeps them unique.
  buckets = {
    documents = "sendocs-documents-${data.aws_caller_identity.current.account_id}"
    backups   = "sendocs-backups-${data.aws_caller_identity.current.account_id}"
  }
}

resource "aws_s3_bucket" "private" {
  for_each = local.buckets
  bucket   = each.value

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "private" {
  for_each = aws_s3_bucket.private
  bucket   = each.value.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Laravel sends a `private` ACL with each upload, which S3 may refuse when ACLs
# are fully disabled. Public ACLs stay blocked above.
resource "aws_s3_bucket_ownership_controls" "documents" {
  bucket = aws_s3_bucket.private["documents"].id

  rule {
    object_ownership = "BucketOwnerPreferred"
  }
}

# The server may write a backup but not delete one. Versioning keeps the
# original if a backup is overwritten.
resource "aws_s3_bucket_versioning" "backups" {
  bucket = aws_s3_bucket.private["backups"].id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "backups" {
  bucket     = aws_s3_bucket.private["backups"].id
  depends_on = [aws_s3_bucket_versioning.backups]

  rule {
    id     = "expire"
    status = "Enabled"

    filter {}

    expiration {
      days = var.backup_retention_days
    }

    noncurrent_version_expiration {
      noncurrent_days = 1
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}
