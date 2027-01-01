data "aws_ami" "ubuntu" {
  most_recent = true
  owners      = ["099720109477"] # Canonical

  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*"]
  }
}

resource "aws_instance" "server" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.server.id]
  iam_instance_profile   = aws_iam_instance_profile.server.name
  user_data              = file("${path.module}/../../../scripts/cloud-init.yaml")

  disable_api_termination = true

  # Cloud-init downloads packages, so the route must exist first.
  associate_public_ip_address = true
  depends_on                  = [aws_route_table_association.public]

  root_block_device {
    volume_type = "gp3"
    volume_size = var.disk_size_gb
    encrypted   = true
  }

  # Containers sit one network hop away from the instance credentials.
  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 2
  }

  tags = { Name = "sendocs" }

  # The disk holds the database, so a newer Ubuntu image or an edited
  # cloud-init file must never replace the server.
  lifecycle {
    prevent_destroy = true
    ignore_changes  = [ami, user_data, associate_public_ip_address]
  }
}
