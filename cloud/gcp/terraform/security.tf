resource "google_compute_firewall" "web" {
  name          = "sendocs-web"
  network       = google_compute_network.main.id
  source_ranges = ["0.0.0.0/0"]

  allow {
    protocol = "tcp"
    ports    = ["80", "443"]
  }

  allow {
    protocol = "udp"
    ports    = ["443"]
  }
}

# SSH is closed to the internet. This range is Google's Identity-Aware Proxy,
# which checks the caller's IAM permissions first.
resource "google_compute_firewall" "ssh" {
  name          = "sendocs-ssh-iap"
  network       = google_compute_network.main.id
  source_ranges = ["35.235.240.0/20"]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

# The app reads and writes files as this account. Its key is created by hand,
# so the secret never enters the Terraform state.
resource "google_service_account" "storage" {
  account_id   = "sendocs-storage"
  display_name = "Sendocs file storage"
}

resource "google_storage_bucket_iam_member" "documents" {
  bucket = google_storage_bucket.documents.name
  role   = "roles/storage.objectAdmin"
  member = google_service_account.storage.member
}

# It may add and read backups, but not delete or overwrite one.
resource "google_storage_bucket_iam_member" "backups" {
  for_each = toset(["roles/storage.objectCreator", "roles/storage.objectViewer"])

  bucket = google_storage_bucket.backups.name
  role   = each.value
  member = google_service_account.storage.member
}

# GitHub Actions signs in with a short-lived token, only from a job of this
# repository in the `production` environment, and may only reach this server.
resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "sendocs-github"
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  attribute_condition                = "assertion.repository_id == '${var.github_repository_id}' && assertion.environment == 'production'"

  attribute_mapping = {
    "google.subject"          = "assertion.sub"
    "attribute.repository_id" = "assertion.repository_id"
  }

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account" "deploy" {
  account_id   = "sendocs-deploy"
  display_name = "Sendocs deploys from GitHub Actions"
}

resource "google_service_account_iam_member" "deploy_github" {
  service_account_id = google_service_account.deploy.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository_id/${var.github_repository_id}"
}

resource "google_iap_tunnel_instance_iam_member" "deploy" {
  zone     = var.zone
  instance = google_compute_instance.server.name
  role     = "roles/iap.tunnelResourceAccessor"
  member   = google_service_account.deploy.member
}

resource "google_compute_instance_iam_member" "deploy" {
  zone          = var.zone
  instance_name = google_compute_instance.server.name
  role          = "roles/compute.osAdminLogin"
  member        = google_service_account.deploy.member
}

# `gcloud compute ssh` looks up the project and the server first. Read-only.
resource "google_project_iam_member" "deploy_viewer" {
  project = var.project_id
  role    = "roles/compute.viewer"
  member  = google_service_account.deploy.member
}
