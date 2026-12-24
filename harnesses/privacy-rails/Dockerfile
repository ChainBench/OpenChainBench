FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY addr ./addr
COPY cmd ./cmd
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/monitor ./cmd/monitor

FROM alpine:3.22
RUN apk add --no-cache ca-certificates && update-ca-certificates && adduser -D -H -u 10001 app
USER app
WORKDIR /app
COPY --from=build /out/monitor /app/monitor
EXPOSE 2112
ENTRYPOINT ["/app/monitor"]
