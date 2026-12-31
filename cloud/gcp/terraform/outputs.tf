output "server_ip" {
  description = "Point the domain's A record here."
  value       = google_compute_address.server.address
}

output "workload_identity_provider" {
  description = "GCP_WORKLOAD_IDENTITY_PROVIDER in the GitHub production environment."
  value       = google_iam_workload_identity_pool_provider.github.name
}

output "deploy_service_account" {
  description = "GCP_DEPLOY_SERVICE_ACCOUNT in the GitHub production environment."
  value       = google_service_account.deploy.email
}

output "storage_service_account" {
  description = "Create the storage key for this account."
  value       = google_service_account.storage.email
}

output "documents_bucket" {
  description = "S3_BUCKET in the server's .env."
  value       = google_storage_bucket.documents.name
}

output "backups_bucket" {
  description = "BACKUP_BUCKET in the server's .env."
  value       = google_storage_bucket.backups.name
}
