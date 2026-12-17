package rpc

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const secret = "k3y-0f-the-provider"

func TestDial_ErrorHidesEndpoint(t *testing.T) {
	_, err := Dial(context.Background(), "https://rpc.example/"+secret+"/%zz", 100)

	if err == nil || strings.Contains(err.Error(), secret) {
		t.Fatalf("err = %v, want an error without the endpoint", err)
	}
}

func TestHead_UnreachableErrorHidesEndpoint(t *testing.T) {
	srv := httptest.NewServer(nil)
	endpoint := srv.URL + "/" + secret
	srv.Close()
	c, err := Dial(context.Background(), endpoint, 100)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	c.sleep = func(context.Context, time.Duration) error { return nil }

	_, err = c.Head(context.Background())

	if err == nil || strings.Contains(err.Error(), secret) {
		t.Fatalf("err = %v, want an error without the endpoint", err)
	}
}
