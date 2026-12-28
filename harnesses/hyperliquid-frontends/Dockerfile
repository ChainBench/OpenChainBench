FROM golang:1.24@sha256:d2d2bc1c84f7e60d7d2438a3836ae7d0c847f4888464e7ec9ba3a1339a1ee804 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -o /out/script ./cmd/script

FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab
WORKDIR /app
COPY --from=build /out/script /app/script
COPY builders.json /app/builders.json
# Mirror of the daily feed plus state.json. Mount a volume here; the
# container runs as nonroot (uid 65532), so a bind mount must be writable
# by that uid.
VOLUME ["/data"]
EXPOSE 2112
ENTRYPOINT ["/app/script"]
CMD ["-builders", "/app/builders.json", "-data", "/data", "-addr", ":2112"]
