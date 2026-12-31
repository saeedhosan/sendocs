terraform {
  required_version = ">= 1.11"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.0"
    }
  }

  # The bucket is given at `terraform init`; see docs/production.md. Cloud
  # Storage locks the state on its own.
  backend "gcs" {
    prefix = "sendocs"
  }
}
