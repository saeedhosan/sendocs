resource "google_compute_network" "main" {
  name                    = "sendocs"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "public" {
  name          = "sendocs-public"
  network       = google_compute_network.main.id
  ip_cidr_range = "10.0.1.0/24"
}

# Keeps the address, and so the DNS record, when the server is replaced.
resource "google_compute_address" "server" {
  name = "sendocs"
}
