package utcday

import (
	"fmt"
	"time"
)

const layout = "2006-01-02"

type Day struct {
	start time.Time
}

func Of(t time.Time) Day {
	y, m, d := t.UTC().Date()
	return Day{start: time.Date(y, m, d, 0, 0, 0, 0, time.UTC)}
}

func Parse(s string) (Day, error) {
	t, err := time.Parse(layout, s)
	if err != nil {
		return Day{}, fmt.Errorf("parse day %q: %w", s, err)
	}
	return Of(t), nil
}

func MustParse(s string) Day {
	d, err := Parse(s)
	if err != nil {
		panic(err)
	}
	return d
}

func (d Day) Start() time.Time  { return d.start }
func (d Day) End() time.Time    { return d.start.AddDate(0, 0, 1) }
func (d Day) Next() Day         { return Day{start: d.End()} }
func (d Day) Prev() Day         { return Day{start: d.start.AddDate(0, 0, -1)} }
func (d Day) IsZero() bool      { return d.start.IsZero() }
func (d Day) Before(o Day) bool { return d.start.Before(o.start) }
func (d Day) After(o Day) bool  { return d.start.After(o.start) }
func (d Day) String() string    { return d.start.Format(layout) }
func (d Day) Equal(o Day) bool  { return d.start.Equal(o.start) }
func (d Day) MarshalText() ([]byte, error) {
	if d.IsZero() {
		return []byte{}, nil
	}
	return []byte(d.String()), nil
}

func (d *Day) UnmarshalText(b []byte) error {
	if len(b) == 0 {
		*d = Day{}
		return nil
	}
	parsed, err := Parse(string(b))
	if err != nil {
		return err
	}
	*d = parsed
	return nil
}
