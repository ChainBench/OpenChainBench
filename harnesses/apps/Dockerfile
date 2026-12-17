FROM golang:1.24-alpine@sha256:8bee1901f1e530bfb4a7850aa7a479d17ae3a18beb6e09064ed54cfd245b7191 AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o /app/collector ./cmd/collector
RUN CGO_ENABLED=0 go build -o /app/materializer ./cmd/materializer
RUN CGO_ENABLED=0 go build -o /app/api ./cmd/api

FROM alpine:3.20@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc
RUN apk add --no-cache ca-certificates tzdata
COPY --from=builder /app/collector /app/collector
COPY --from=builder /app/materializer /app/materializer
COPY --from=builder /app/api /app/api
COPY migrations/ /app/migrations/
