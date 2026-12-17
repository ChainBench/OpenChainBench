package rpc

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
	gethrpc "github.com/ethereum/go-ethereum/rpc"
)

const (
	minWindow      = 100
	growAfter      = 4
	maxAttempts    = 8
	firstBackoff   = time.Second
	requestTimeout = 60 * time.Second
)

var ErrNullResult = errors.New("node returned null")

type Header struct {
	Number uint64
	Time   time.Time
}

type Client struct {
	raw       *gethrpc.Client
	eth       *ethclient.Client
	maxWindow uint64
	window    uint64
	streak    int
	sleep     func(context.Context, time.Duration) error
}

func Dial(ctx context.Context, endpoint string, window uint64) (*Client, error) {
	raw, err := gethrpc.DialOptions(
		ctx,
		endpoint,
		gethrpc.WithHTTPClient(&http.Client{Timeout: requestTimeout}),
	)
	if err != nil {
		return nil, fmt.Errorf("dial: %w", redact(err))
	}
	return &Client{
		raw:       raw,
		eth:       ethclient.NewClient(raw),
		maxWindow: window,
		window:    window,
		sleep:     sleepCtx,
	}, nil
}

func (c *Client) Close() { c.raw.Close() }

func (c *Client) Head(ctx context.Context) (Header, error) {
	return c.header(ctx, "latest")
}

func (c *Client) HeaderAt(ctx context.Context, n uint64) (Header, error) {
	return c.header(ctx, hexutil.EncodeUint64(n))
}

func (c *Client) header(ctx context.Context, tag string) (Header, error) {
	var raw struct {
		Number    hexutil.Uint64 `json:"number"`
		Timestamp *hexutil.Big   `json:"timestamp"`
	}
	err := c.retry(ctx, func(ctx context.Context) error {
		if err := c.raw.CallContext(ctx, &raw, "eth_getBlockByNumber", tag, false); err != nil {
			return err
		}
		if raw.Timestamp == nil {
			return ErrNullResult
		}
		return nil
	})
	if err != nil {
		return Header{}, fmt.Errorf("block %s: %w", tag, err)
	}
	return Header{
		Number: uint64(raw.Number),
		Time:   time.Unix(raw.Timestamp.ToInt().Int64(), 0).UTC(),
	}, nil
}

func (c *Client) Call(ctx context.Context, to common.Address, data []byte) ([]byte, error) {
	return c.call(ctx, to, data, nil)
}

func (c *Client) CallAt(
	ctx context.Context,
	to common.Address,
	data []byte,
	block uint64,
) ([]byte, error) {
	return c.call(ctx, to, data, new(big.Int).SetUint64(block))
}

func (c *Client) call(
	ctx context.Context,
	to common.Address,
	data []byte,
	block *big.Int,
) ([]byte, error) {
	var out []byte
	err := c.retry(ctx, func(ctx context.Context) error {
		var err error
		out, err = c.eth.CallContract(ctx, ethereum.CallMsg{To: &to, Data: data}, block)
		return err
	})
	return out, err
}

func (c *Client) Logs(
	ctx context.Context,
	from, to uint64,
	addresses []common.Address,
	topics [][]common.Hash,
) ([]types.Log, error) {
	var out []types.Log
	for start := from; start <= to; {
		end := min(start+c.window-1, to)
		q := map[string]any{
			"fromBlock": hexutil.EncodeUint64(start),
			"toBlock":   hexutil.EncodeUint64(end),
			"address":   addresses,
		}
		if topics != nil {
			q["topics"] = topics
		}
		var logs []types.Log
		err := c.retry(ctx, func(ctx context.Context) error {
			logs = nil
			if err := c.raw.CallContext(ctx, &logs, "eth_getLogs", q); err != nil {
				return err
			}
			if logs == nil {
				return ErrNullResult
			}
			return nil
		})
		if rangeRefused(err) && c.window > minWindow {
			c.window = max(c.window/2, minWindow)
			c.streak = 0
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("logs %d-%d: %w", start, end, err)
		}
		out = append(out, logs...)
		c.grow()
		start = end + 1
	}
	return out, nil
}

func (c *Client) grow() {
	c.streak++
	if c.streak >= growAfter && c.window < c.maxWindow {
		c.window = min(c.window*2, c.maxWindow)
		c.streak = 0
	}
}

func (c *Client) retry(ctx context.Context, call func(context.Context) error) error {
	backoff := firstBackoff
	var err error
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		err = call(ctx)
		if err == nil || !transient(err) || attempt == maxAttempts {
			return redact(err)
		}
		if serr := c.sleep(ctx, backoff); serr != nil {
			return errors.Join(redact(err), serr)
		}
		backoff *= 2
	}
	return redact(err)
}

func redact(err error) error {
	var urlErr *url.Error
	if !errors.As(err, &urlErr) {
		return err
	}
	return fmt.Errorf("%s: %w", urlErr.Op, urlErr.Err)
}

func rangeRefused(err error) bool {
	var rpcErr gethrpc.Error
	if errors.As(err, &rpcErr) {
		return !rateLimited(rpcErr)
	}
	var httpErr gethrpc.HTTPError
	return errors.As(err, &httpErr) && httpErr.StatusCode == http.StatusRequestEntityTooLarge
}

func transient(err error) bool {
	var httpErr gethrpc.HTTPError
	if errors.As(err, &httpErr) {
		return httpErr.StatusCode == http.StatusTooManyRequests ||
			httpErr.StatusCode >= http.StatusInternalServerError
	}
	var rpcErr gethrpc.Error
	if errors.As(err, &rpcErr) {
		return rateLimited(rpcErr)
	}
	return !errors.Is(err, context.Canceled)
}

func rateLimited(err gethrpc.Error) bool {
	msg := strings.ToLower(err.Error())
	return err.ErrorCode() == http.StatusTooManyRequests ||
		strings.Contains(msg, "rate limit") ||
		strings.Contains(msg, "too many requests")
}

func sleepCtx(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
