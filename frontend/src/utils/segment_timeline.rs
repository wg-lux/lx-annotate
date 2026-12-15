const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

fn safe_integer_from_number(value: f64) -> Option<i64> {
    is_safe_integer(value).then(|| value as i64)
}

struct FrameOffset(i64);

impl FrameOffset {
    fn from_number(value: f64) -> Option<Self> {
        safe_integer_from_number(value).map(Self)
    }
}

struct FrameOrdinal(i64);

impl FrameOrdinal {
    fn from_number(value: f64) -> Option<Self> {
        safe_integer_from_number(value)
            .filter(|number| *number >= 0)
            .map(Self)
    }

    fn checked_offset(&self, offset: FrameOffset) -> Option<i64> {
        self.0
            .checked_add(offset.0)
            .filter(|target| (-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(target))
    }
}

#[no_mangle]
pub extern "C" fn is_presentation_timestamp(value: f64) -> bool {
    value.is_finite() && value >= 0.0
}

#[no_mangle]
pub extern "C" fn is_safe_integer(value: f64) -> bool {
    value.abs() <= MAX_SAFE_INTEGER as f64 && value.trunc() == value
}

#[repr(u32)]
pub enum FrameBoundaryValidation {
    Valid = 0,
    InvalidTimestamp = 1,
    InvalidOrdinal = 2,
}

#[no_mangle]
pub extern "C" fn validate_frame_boundary(number: f64, time: f64) -> FrameBoundaryValidation {
    if !is_presentation_timestamp(time) {
        FrameBoundaryValidation::InvalidTimestamp
    } else if FrameOrdinal::from_number(number).is_none() {
        FrameBoundaryValidation::InvalidOrdinal
    } else {
        FrameBoundaryValidation::Valid
    }
}

#[repr(u32)]
pub enum SegmentRangeValidation {
    Valid = 0,
    NonFiniteTimestamps = 1,
    InvalidRange = 2,
    InvalidDuration = 3,
    ExceedsDuration = 4,
}

#[no_mangle]
pub extern "C" fn validate_segment_range(
    start: f64,
    end: f64,
    duration: f64,
    has_duration: bool,
) -> SegmentRangeValidation {
    if !start.is_finite() || !end.is_finite() {
        return SegmentRangeValidation::NonFiniteTimestamps;
    }
    if start < 0.0 || end <= start {
        return SegmentRangeValidation::InvalidRange;
    }
    if has_duration {
        if !duration.is_finite() || duration <= 0.0 {
            return SegmentRangeValidation::InvalidDuration;
        }
        if end > duration {
            return SegmentRangeValidation::ExceedsDuration;
        }
    }
    SegmentRangeValidation::Valid
}

#[no_mangle]
pub extern "C" fn is_following_frame(
    previous_number: f64,
    previous_time: f64,
    number: f64,
    time: f64,
) -> bool {
    let (Some(previous), Some(current)) = (
        FrameOrdinal::from_number(previous_number),
        FrameOrdinal::from_number(number),
    ) else {
        return false;
    };
    previous.checked_offset(FrameOffset(1)) == Some(current.0)
        && is_presentation_timestamp(previous_time)
        && is_presentation_timestamp(time)
        && time > previous_time
}

#[no_mangle]
pub extern "C" fn frame_offset_target(frame_number: f64, offset: f64) -> f64 {
    let (Some(frame), Some(offset)) = (
        FrameOrdinal::from_number(frame_number),
        FrameOffset::from_number(offset),
    ) else {
        return f64::NAN;
    };
    frame
        .checked_offset(offset)
        .map_or(f64::NAN, |target| target as f64)
}
