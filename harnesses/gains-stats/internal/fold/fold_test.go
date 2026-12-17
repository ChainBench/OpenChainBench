package fold_test

import (
	"errors"
	"math/big"
	"testing"

	"github.com/ethereum/go-ethereum/common"
	"github.com/google/go-cmp/cmp"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/fold"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/gains"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/utcday"
)

const (
	usdc uint8 = 3
	weth uint8 = 2
	liq        = 6
)

var (
	day         = utcday.MustParse("2026-11-10")
	alice       = common.HexToAddress("0xa1")
	bob         = common.HexToAddress("0xb2")
	collaterals = map[uint8]fold.Collateral{
		usdc: {Symbol: "USDC", Precision: big.NewInt(1e6), Stable: true},
		weth: {Symbol: "WETH", Precision: pow10(18), Stable: false},
	}
)

func pow10(n int64) *big.Int { return new(big.Int).Exp(big.NewInt(10), big.NewInt(n), nil) }

func units(whole int64, precision *big.Int) *big.Int {
	return new(big.Int).Mul(big.NewInt(whole), precision)
}

func at(
	block uint64,
	index uint,
) gains.Position {
	return gains.Position{Block: block, Index: index}
}

func TestDay_VolumeFeesAndTraders(t *testing.T) {
	usdcP, wethP := collaterals[usdc].Precision, collaterals[weth].Precision
	events := []gains.Event{
		gains.Fee{
			Pos:          at(1, 0),
			Collateral:   usdc,
			Trader:       alice,
			PositionSize: units(10_000, usdcP),
			TotalFees:    units(4, usdcP),
		},
		gains.Fee{Pos: at(2, 0), Collateral: usdc, Trader: alice, PositionSize: units(5_000, usdcP),
			OrderType: liq, TotalFees: units(50, usdcP)},
		gains.Fee{
			Pos:          at(3, 0),
			Collateral:   weth,
			Trader:       bob,
			PositionSize: units(2, wethP),
			TotalFees:    big.NewInt(1e15),
		},
		gains.Price{Pos: at(3, 1), Collateral: weth, UsdE8: big.NewInt(3_000e8)},
		gains.Price{Pos: at(4, 1), Collateral: weth, UsdE8: big.NewInt(3_200e8)},
		gains.FeeShare{
			Pos:        at(1, 1),
			Kind:       gains.FeeGov,
			Collateral: usdc,
			Amount:     units(3, usdcP),
		},
		gains.FeeShare{
			Pos:        at(1, 2),
			Kind:       gains.FeeVault,
			Collateral: usdc,
			Amount:     big.NewInt(500_000),
		},
		gains.FeeShare{
			Pos:        at(1, 3),
			Kind:       gains.FeeVaultOc,
			Collateral: usdc,
			Amount:     big.NewInt(250_000),
		},
		gains.FeeShare{
			Pos:        at(1, 4),
			Kind:       gains.FeeOtc,
			Collateral: usdc,
			Amount:     big.NewInt(250_000),
		},
		gains.HoldingFee{Pos: at(2, 1), Collateral: usdc, ToVault: units(2, usdcP)},
	}

	row, _, err := fold.Day(day, collaterals, fold.NewCarry(), events)
	if err != nil {
		t.Fatal(err)
	}

	want := map[uint8]fold.CollateralDay{
		usdc: {VolumeCents: 1_500_000, TradingFeeCents: 400, LiquidationFeeCents: 5_000},
		weth: {VolumeCents: 620_000, TradingFeeCents: 310},
	}
	if diff := cmp.Diff(want, row.Collaterals); diff != "" {
		t.Errorf("collaterals (-want +got):\n%s", diff)
	}
	if row.Actions != 3 || row.GovFeeCents != 300 || row.VaultFeeCents != 75 ||
		row.StakerFeeCents != 25 || row.HoldingFeeCents != 200 {
		t.Errorf("row = %+v", row)
	}
	if diff := cmp.Diff([]common.Address{alice, bob}, row.Traders); diff != "" {
		t.Errorf("traders (-want +got):\n%s", diff)
	}
}

func TestDay_OpenInterestCarriesAndLaterLogWins(t *testing.T) {
	usdcP := collaterals[usdc].Precision
	first := []gains.Event{
		gains.Oi{
			Pos:        at(10, 5),
			Collateral: usdc,
			Pair:       0,
			Long:       units(900, usdcP),
			Short:      units(100, usdcP),
		},
		gains.Oi{
			Pos:        at(10, 2),
			Collateral: usdc,
			Pair:       0,
			Long:       units(1, usdcP),
			Short:      units(1, usdcP),
		},
		gains.Oi{
			Pos:        at(12, 0),
			Collateral: usdc,
			Pair:       1,
			Long:       units(50, usdcP),
			Short:      units(0, usdcP),
		},
		gains.Oi{
			Pos:        at(11, 0),
			Collateral: usdc,
			Pair:       1,
			Long:       units(7, usdcP),
			Short:      units(7, usdcP),
		},
	}
	firstRow, carry, err := fold.Day(day, collaterals, fold.NewCarry(), first)
	if err != nil {
		t.Fatal(err)
	}
	if got := firstRow.Collaterals[usdc]; got.OiLongCents != 95_000 || got.OiShortCents != 10_000 {
		t.Errorf("first day oi long %d short %d cents, want 95000 and 10000",
			got.OiLongCents, got.OiShortCents)
	}
	second := []gains.Event{
		gains.Oi{
			Pos:        at(20, 0),
			Collateral: usdc,
			Pair:       1,
			Long:       units(70, usdcP),
			Short:      units(30, usdcP),
		},
	}

	row, _, err := fold.Day(day.Next(), collaterals, carry, second)
	if err != nil {
		t.Fatal(err)
	}

	got := row.Collaterals[usdc]
	if got.OiLongCents != 97_000 || got.OiShortCents != 13_000 {
		t.Errorf(
			"oi long %d short %d cents, want 97000 and 13000",
			got.OiLongCents,
			got.OiShortCents,
		)
	}
}

func TestDay_OpenInterestBeforeV10(t *testing.T) {
	carry := fold.NewCarry()
	carry.OiBeforeV10[fold.OiKey{Collateral: weth, Pair: 4}] = fold.OiSides{
		Long:  units(3, gains.PrecisionBeforeV10),
		Short: new(big.Int),
	}
	events := []gains.Event{
		gains.Price{Pos: at(1, 0), Collateral: weth, UsdE8: big.NewInt(2_000e8)},
		gains.OiBeforeV10{
			Pos: at(2, 0), Collateral: weth, Pair: 4, MovedLong: true,
			Delta: units(1, gains.PrecisionBeforeV10),
			Long:  units(2, gains.PrecisionBeforeV10), Short: new(big.Int),
		},
		gains.Oi{
			Pos: at(3, 0), Collateral: weth, Pair: 4,
			Long:  units(1, collaterals[weth].Precision),
			Short: units(1, collaterals[weth].Precision),
		},
	}

	row, _, err := fold.Day(day, collaterals, carry, events)
	if err != nil {
		t.Fatal(err)
	}

	if got := row.Collaterals[weth]; got.OiLongCents != 600_000 || got.OiShortCents != 200_000 {
		t.Errorf("oi long %d short %d cents, want 600000 and 200000",
			got.OiLongCents, got.OiShortCents)
	}
}

func TestDay_PriceCarriesToQuietDay(t *testing.T) {
	wethP := collaterals[weth].Precision
	_, carry, err := fold.Day(day, collaterals, fold.NewCarry(), []gains.Event{
		gains.Price{Pos: at(1, 0), Collateral: weth, UsdE8: big.NewInt(4_000e8)},
	})
	if err != nil {
		t.Fatal(err)
	}

	row, _, err := fold.Day(day.Next(), collaterals, carry, []gains.Event{
		gains.HoldingFee{Pos: at(9, 0), Collateral: weth, ToVault: wethP},
	})
	if err != nil {
		t.Fatal(err)
	}

	if row.HoldingFeeCents != 400_000 {
		t.Errorf("holding fee %d cents, want 400000 at the carried price", row.HoldingFeeCents)
	}
}

func TestDay_NoPriceFailsTheDay(t *testing.T) {
	events := []gains.Event{
		gains.Fee{
			Pos:          at(1, 0),
			Collateral:   weth,
			Trader:       bob,
			PositionSize: pow10(18),
			TotalFees:    big.NewInt(1),
		},
	}

	_, _, err := fold.Day(day, collaterals, fold.NewCarry(), events)

	var noPrice *fold.NoPriceError
	if !errors.As(err, &noPrice) || noPrice.Collateral != weth {
		t.Fatalf("err = %v, want NoPriceError on collateral %d", err, weth)
	}
}

func TestDay_AmountBeyondPublishedRangeFailsTheDay(t *testing.T) {
	events := []gains.Event{
		gains.Fee{
			Pos:          at(1, 0),
			Collateral:   usdc,
			Trader:       alice,
			PositionSize: units(100_000_000_000_000, collaterals[usdc].Precision),
			TotalFees:    big.NewInt(1),
		},
	}

	_, _, err := fold.Day(day, collaterals, fold.NewCarry(), events)

	if !errors.Is(err, fold.ErrOutOfRange) {
		t.Fatalf("err = %v, want ErrOutOfRange", err)
	}
}
