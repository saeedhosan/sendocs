variable "project_id" {
  description = "Google Cloud project for every resource."
  type        = string
}

variable "region" {
  description = "Region for the network, address, and buckets."
  type        = string
}

variable "zone" {
  description = "Zone for the server, inside the region."
  type        = string
}

variable "machine_type" {
  description = "Server size. Must be an x86 type, as the images are built for x86."
  type        = string
  default     = "e2-small"
}

variable "disk_size_gb" {
  description = "Server disk, which holds the system, images, PostgreSQL, and Redis."
  type        = number
  default     = 30
}

variable "backup_retention_days" {
  description = "Days a database backup is kept."
  type        = number
  default     = 30
}

variable "github_repository_id" {
  description = "Numeric id of the GitHub repository that may deploy."
  type        = string
  default     = "1403502009"
}
