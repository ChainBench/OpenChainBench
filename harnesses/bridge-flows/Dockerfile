FROM golang:1.24@sha256:d2d2bc1c84f7e60d7d2438a3836ae7d0c847f4888464e7ec9ba3a1339a1ee804 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -o /out/bridge-flows ./cmd/script

FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab
WORKDIR /app
COPY --from=build /out/bridge-flows /app/bridge-flows
# Hourly burn buckets and the per-chain cursor live in /data/state.json.
# Runs as nonroot (uid 65532): a bind mount must be writable by that uid.
VOLUME ["/data"]
EXPOSE 2112
ENTRYPOINT ["/app/bridge-flows"]
