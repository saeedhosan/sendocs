output "server_ip" {
  description = "Point the domain's A record here."
  value       = aws_eip.server.public_ip
}

output "instance_id" {
  description = "AWS_INSTANCE_ID in the GitHub production environment."
  value       = aws_instance.server.id
}

output "deploy_role_arn" {
  description = "AWS_DEPLOY_ROLE_ARN in the GitHub production environment."
  value       = aws_iam_role.deploy.arn
}

output "documents_bucket" {
  description = "S3_BUCKET in the server's .env."
  value       = aws_s3_bucket.private["documents"].bucket
}

output "backups_bucket" {
  description = "BACKUP_BUCKET in the server's .env."
  value       = aws_s3_bucket.private["backups"].bucket
}
