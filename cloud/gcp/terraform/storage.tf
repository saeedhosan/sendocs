resource "google_storage_bucket" "documents" {
  name                     = "sendocs-documents-${var.project_id}"
  location                 = var.region
  public_access_prevention = "enforced"

  # Laravel sends a `private` ACL with each upload, which Cloud Storage refuses
  # when ACLs are disabled. Public access stays blocked above.
  uniform_bucket_level_access = false

  # A document deleted in the app is gone at once, not kept for a week.
  soft_delete_policy {
    retention_duration_seconds = 0
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_storage_bucket" "backups" {
  name                        = "sendocs-backups-${var.project_id}"
  location                    = var.region
  public_access_prevention    = "enforced"
  uniform_bucket_level_access = true

  soft_delete_policy {
    retention_duration_seconds = 0
  }

  lifecycle_rule {
    condition {
      age = var.backup_retention_days
    }
    action {
      type = "Delete"
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}
