package lightclient

import (
	"errors"
	"fmt"

	lightstore "github.com/cometbft/cometbft/light/store"
)

const (
	ColdGapWithinBudgetStatus  = "COLD_SEQUENTIAL_GAP_WITHIN_PROCESS_BUDGET"
	ColdGapExceedsBudgetStatus = "COLD_SEQUENTIAL_GAP_EXCEEDS_PROCESS_BUDGET"
	TrustedTargetReuseStatus   = "TRUSTED_TARGET_PRESENT_REUSE"
)

// ColdSequentialGapMeasurement is a conservative lower-bound measurement of
// the primary provider work required by CometBFT SequentialVerification. Each
// light block requires at least one /commit and one /validators request.
type ColdSequentialGapMeasurement struct {
	Status                      string `json:"status"`
	TargetAlreadyTrusted        bool   `json:"targetAlreadyTrusted"`
	TrustedBaseHeight           int64  `json:"trustedBaseHeight"`
	TargetHeight                int64  `json:"targetHeight"`
	ColdGapHeights              uint64 `json:"coldGapHeights"`
	MinimumPrimaryHTTPRequests  uint64 `json:"minimumPrimaryHttpRequests"`
	MinimumPacedMilliseconds    uint64 `json:"minimumPacedMilliseconds"`
	ProcessBudgetMilliseconds   int64  `json:"processBudgetMilliseconds"`
	MaxPrimaryRequestsPerSecond int    `json:"maxPrimaryRequestsPerSecond"`
}

func MeasureColdSequentialGap(trustedStore lightstore.Store, request VerifyRequest, maxRequestsPerSecond int) (ColdSequentialGapMeasurement, error) {
	if trustedStore == nil {
		return ColdSequentialGapMeasurement{}, errors.New("trusted store required")
	}
	if maxRequestsPerSecond < 1 {
		return ColdSequentialGapMeasurement{}, errors.New("positive request pace required")
	}

	measurement := ColdSequentialGapMeasurement{
		TargetHeight:                request.TargetHeight,
		ProcessBudgetMilliseconds:   request.ProcessBudgetMilliseconds,
		MaxPrimaryRequestsPerSecond: maxRequestsPerSecond,
	}
	target, err := trustedStore.LightBlock(request.TargetHeight)
	if err == nil {
		if target == nil || target.Height != request.TargetHeight {
			return ColdSequentialGapMeasurement{}, errors.New("trusted target lookup returned the wrong height")
		}
		measurement.Status = TrustedTargetReuseStatus
		measurement.TargetAlreadyTrusted = true
		measurement.TrustedBaseHeight = request.TargetHeight
		return measurement, nil
	}
	if !errors.Is(err, lightstore.ErrLightBlockNotFound) {
		return ColdSequentialGapMeasurement{}, fmt.Errorf("inspect trusted target: %w", err)
	}

	baseHeight := request.Checkpoint.Height
	lastHeight, err := trustedStore.LastLightBlockHeight()
	if err != nil {
		return ColdSequentialGapMeasurement{}, fmt.Errorf("inspect last trusted height: %w", err)
	}
	switch {
	case lastHeight == -1 || lastHeight < request.Checkpoint.Height:
		// NewClient will establish the Owner-accepted checkpoint before walking.
	case lastHeight < request.TargetHeight:
		baseHeight = lastHeight
	default:
		previous, previousErr := trustedStore.LightBlockBefore(request.TargetHeight)
		if errors.Is(previousErr, lightstore.ErrLightBlockNotFound) {
			return ColdSequentialGapMeasurement{}, errors.New("trusted store is ahead of target without a lower trusted block")
		}
		if previousErr != nil {
			return ColdSequentialGapMeasurement{}, fmt.Errorf("inspect trusted block before target: %w", previousErr)
		}
		if previous == nil || previous.Height < 1 || previous.Height >= request.TargetHeight {
			return ColdSequentialGapMeasurement{}, errors.New("trusted block before target has an invalid height")
		}
		baseHeight = previous.Height
	}
	if baseHeight < 1 || baseHeight >= request.TargetHeight {
		return ColdSequentialGapMeasurement{}, errors.New("cold sequential base height is invalid")
	}

	gap := uint64(request.TargetHeight - baseHeight)
	minimumRequests := gap * 2
	minimumMilliseconds := uint64(0)
	if minimumRequests > 1 {
		intervals := minimumRequests - 1
		minimumMilliseconds = (intervals*1000 + uint64(maxRequestsPerSecond) - 1) / uint64(maxRequestsPerSecond)
	}
	measurement.TrustedBaseHeight = baseHeight
	measurement.ColdGapHeights = gap
	measurement.MinimumPrimaryHTTPRequests = minimumRequests
	measurement.MinimumPacedMilliseconds = minimumMilliseconds
	measurement.Status = ColdGapWithinBudgetStatus
	if minimumMilliseconds >= uint64(request.ProcessBudgetMilliseconds) {
		measurement.Status = ColdGapExceedsBudgetStatus
	}
	return measurement, nil
}
