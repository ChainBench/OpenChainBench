# Build stage
FROM golang:1.24-alpine@sha256:8bee1901f1e530bfb4a7850aa7a479d17ae3a18beb6e09064ed54cfd245b7191 AS builder

WORKDIR /app

# Install dependencies
RUN unset HTTP_PROXY HTTPS_PROXY http_proxy https_proxy && apk add --no-cache git

# Copy go mod files
COPY go.mod go.sum ./
RUN unset HTTP_PROXY HTTPS_PROXY http_proxy https_proxy && go mod download

# Copy source code
COPY . .

# Build the binary
RUN CGO_ENABLED=0 GOOS=linux go build -o /app/monitor ./cmd/script

# Runtime stage
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e

WORKDIR /app

COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt

# Copy binary from builder
COPY --from=builder /app/monitor /app/monitor

# Expose metrics port
EXPOSE 2112

# Run the monitor
CMD ["/app/monitor"]
