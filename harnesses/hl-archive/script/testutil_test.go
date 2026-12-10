package script

import (
	"fmt"
	"time"
)

// timeStub re-exports time.Time so the test files can stay terse.
type timeStub = time.Time

func parseDay(s string) time.Time {
	t, _ := time.Parse("2006-01-02", s)
	return t
}

func publishedBuilders() []Builder {
	out := make([]Builder, minPublishedBuilders)
	for i := range out {
		out[i] = Builder{
			Slug:    fmt.Sprintf("test%d", i),
			Name:    fmt.Sprintf("Test %d", i),
			Address: fmt.Sprintf("0x%040x", i+1),
		}
	}
	return out
}
