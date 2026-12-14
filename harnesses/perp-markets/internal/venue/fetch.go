package venue

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const maxResponseBytes = 32 << 20

func NewClient() *http.Client {
	refuse := func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &http.Client{CheckRedirect: refuse}
}

type FetchError struct {
	Code snapshot.FetchErrorCode
	Err  error
}

func (e *FetchError) Error() string { return fmt.Sprintf("%s: %v", e.Code, e.Err) }

func (e *FetchError) Unwrap() error { return e.Err }

func (e *FetchError) FetchCode() snapshot.FetchErrorCode { return e.Code }

type httpStatusError struct {
	URL    string
	Status int
}

func (e *httpStatusError) Error() string { return fmt.Sprintf("GET %s: HTTP %d", e.URL, e.Status) }

type rejectedError struct {
	Venue   string
	Path    string
	Code    string
	Message string
}

func (e *rejectedError) Error() string {
	return fmt.Sprintf("%s %s: code %s %s", e.Venue, e.Path, e.Code, e.Message)
}

func apiError(venue, path, code, message string) error {
	return &FetchError{
		Code: snapshot.FetchErrorCodeUpstreamStatus,
		Err:  &rejectedError{Venue: venue, Path: path, Code: code, Message: message},
	}
}

func rateLimitError(venue, path, code, message string) error {
	return &FetchError{
		Code: snapshot.FetchErrorCodeRateLimited,
		Err:  &rejectedError{Venue: venue, Path: path, Code: code, Message: message},
	}
}

func decodeError(format string, args ...any) error {
	return &FetchError{Code: snapshot.FetchErrorCodeDecode, Err: fmt.Errorf(format, args...)}
}

type read struct {
	path string
	out  any
}

type getter func(ctx context.Context, path string, out any) error

func plainGet(client *http.Client, baseURL string) getter {
	return func(ctx context.Context, path string, out any) error {
		return getJSON(ctx, client, baseURL+path, out)
	}
}

func getEach(ctx context.Context, get getter, reads []read) error {
	for _, r := range reads {
		if err := get(ctx, r.path, r.out); err != nil {
			return err
		}
	}
	return nil
}

type listRead struct {
	read
	empty func() bool
}

func list[T any](path string, rows *[]T) listRead {
	return listRead{
		read:  read{path: path, out: rows},
		empty: func() bool { return len(*rows) == 0 },
	}
}

func getLists(ctx context.Context, get getter, instruments listRead, details ...listRead) error {
	reads := []read{instruments.read}
	for _, d := range details {
		reads = append(reads, d.read)
	}
	if err := getEach(ctx, get, reads); err != nil {
		return err
	}
	if instruments.empty() {
		return nil
	}
	for _, d := range details {
		if d.empty() {
			return decodeError("%s: empty list while instruments are listed", d.path)
		}
	}
	return nil
}

type codedEnvelope struct {
	Code string `json:"code"`
	Msg  string `json:"msg"`
	Data any    `json:"data"`
}

type codedAPI struct {
	venue         string
	client        *http.Client
	baseURL       string
	okCode        string
	rateLimitCode string
}

func (a codedAPI) get(ctx context.Context, path string, data any) error {
	env := codedEnvelope{Data: data}
	if err := getJSON(ctx, a.client, a.baseURL+path, &env); err != nil {
		return err
	}
	switch env.Code {
	case a.okCode:
		return nil
	case a.rateLimitCode:
		return rateLimitError(a.venue, path, env.Code, env.Msg)
	default:
		return apiError(a.venue, path, env.Code, env.Msg)
	}
}

func getJSON(ctx context.Context, client *http.Client, url string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return fmt.Errorf("build request %s: %w", url, err)
	}
	return doJSON(client, req, out)
}

func postJSON(ctx context.Context, client *http.Client, url string, body, out any) error {
	payload, err := json.Marshal(body)
	if err != nil {
		return fmt.Errorf("encode body for %s: %w", url, err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("build request %s: %w", url, err)
	}
	req.Header.Set("Content-Type", "application/json")
	return doJSON(client, req, out)
}

func doJSON(client *http.Client, req *http.Request, out any) error {
	resp, err := client.Do(req)
	if err != nil {
		return transportError(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if err := statusError(req.URL.String(), resp.StatusCode); err != nil {
		return err
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxResponseBytes)).Decode(out); err != nil {
		if ctxErr := req.Context().Err(); ctxErr != nil {
			return transportError(ctxErr)
		}
		return &FetchError{
			Code: snapshot.FetchErrorCodeDecode,
			Err:  fmt.Errorf("decode %s: %w", req.URL, err),
		}
	}
	return nil
}

func statusError(url string, status int) error {
	switch {
	case status == http.StatusTooManyRequests || status == http.StatusTeapot:
		return &FetchError{
			Code: snapshot.FetchErrorCodeRateLimited,
			Err:  &httpStatusError{URL: url, Status: status},
		}
	case status < 200 || status >= 300:
		return &FetchError{
			Code: snapshot.FetchErrorCodeUpstreamStatus,
			Err:  &httpStatusError{URL: url, Status: status},
		}
	default:
		return nil
	}
}

func transportError(err error) error {
	if errors.Is(err, context.DeadlineExceeded) {
		return &FetchError{Code: snapshot.FetchErrorCodeTimeout, Err: err}
	}
	return &FetchError{Code: snapshot.FetchErrorCodeUnreachable, Err: err}
}
