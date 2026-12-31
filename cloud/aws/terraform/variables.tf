variable "region" {
  description = "AWS region for every resource."
  type        = string
}

variable "instance_type" {
  description = "Server size. Must be an Arm (Graviton) type, as the images are built for Arm."
  type        = string
  default     = "t4g.small"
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

variable "github_subject" {
  description = "Repository part of the OIDC subject. GitHub adds the numeric owner and repository ids for repositories created after July 15, 2026."
  type        = string
  default     = "saeedhosan@78552486/sendocs@1403502009"
}
