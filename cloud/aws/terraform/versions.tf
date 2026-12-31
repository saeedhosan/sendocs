terraform {
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # The bucket and region are given at `terraform init`; see docs/production.md.
  # The lock file stops two applies from running at the same time.
  backend "s3" {
    key          = "sendocs/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}
