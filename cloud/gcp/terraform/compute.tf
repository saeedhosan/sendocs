data "google_compute_image" "ubuntu" {
  project = "ubuntu-os-cloud"
  family  = "ubuntu-2404-lts-amd64"
}

resource "google_compute_instance" "server" {
  name                = "sendocs"
  machine_type        = var.machine_type
  deletion_protection = true

  # Lets a changed `machine_type` restart the server instead of failing.
  allow_stopping_for_update = true

  boot_disk {
    initialize_params {
      image = data.google_compute_image.ubuntu.self_link
      type  = "pd-balanced"
      size  = var.disk_size_gb
    }
  }

  network_interface {
    subnetwork = google_compute_subnetwork.public.id

    access_config {
      nat_ip = google_compute_address.server.address
    }
  }

  # OS Login ties shell access to IAM instead of to keys on the server.
  metadata = {
    enable-oslogin = "TRUE"
    user-data      = file("${path.module}/../../../scripts/cloud-init.yaml")
  }

  # The disk holds the database, so a newer Ubuntu image or an edited
  # cloud-init file must never replace the server. Grow the disk with gcloud.
  lifecycle {
    prevent_destroy = true
    ignore_changes  = [boot_disk[0].initialize_params, metadata["user-data"]]
  }
}
