const ENTITY_ID = Object.freeze({
	PLAYER: 0,
	QUEUE: 1,
	TRACK: 2,
});

const ENTITY_UPDATE_FLAGS = Object.freeze({
	TRUNCATED: 1 << 0,
});

const TRACK_ATTRIBUTE_ID = Object.freeze({
	ARTIST: 0,
	ALBUM: 1,
	TITLE: 2,
	DURATION: 3,
});

const PLAYER_ATTRIBUTE_ID = Object.freeze({
	NAME: 0,
	PLAYBACK_INFO: 1,
	VOLUME: 2,
});

interface AMSState {
	player: {
		name?: string;
		volume?: number;
	};
	playback: {
		state?: number;
		rate?: number;
		elapsed?: number;
	};
	track: {
		artist?: string;
		album?: string;
		title?: string;
		duration?: number;
	};
	deviceName?: string;
}

function applyPlayerAttribute(state: AMSState, attributeID: number, value: string): boolean {
	if (PLAYER_ATTRIBUTE_ID.NAME === attributeID) {
		state.player.name = value;
	} else if (PLAYER_ATTRIBUTE_ID.PLAYBACK_INFO === attributeID) {
		const parts = value.split(",");
		state.playback.state = Number(parts[0]);
		state.playback.rate = Number(parts[1]);
		state.playback.elapsed = Number(parts[2]);
	} else if (PLAYER_ATTRIBUTE_ID.VOLUME === attributeID) {
		state.player.volume = Number(value);
	} else {
		return false;
	}

	return true;
}

function applyTrackAttribute(state: AMSState, attributeID: number, value: string): boolean {
	if (TRACK_ATTRIBUTE_ID.ARTIST === attributeID) state.track.artist = value;
	else if (TRACK_ATTRIBUTE_ID.ALBUM === attributeID) state.track.album = value;
	else if (TRACK_ATTRIBUTE_ID.TITLE === attributeID) state.track.title = value;
	else if (TRACK_ATTRIBUTE_ID.DURATION === attributeID) state.track.duration = Number(value);
	else return false;

	return true;
}

function shouldReadFullTrackAttribute(attributeID: number, flags: number) {
	if (flags & ENTITY_UPDATE_FLAGS.TRUNCATED) return true;
	return (
		TRACK_ATTRIBUTE_ID.ARTIST === attributeID ||
		TRACK_ATTRIBUTE_ID.ALBUM === attributeID ||
		TRACK_ATTRIBUTE_ID.TITLE === attributeID
	);
}

export {
	type AMSState,
	applyPlayerAttribute,
	applyTrackAttribute,
	ENTITY_ID,
	ENTITY_UPDATE_FLAGS,
	PLAYER_ATTRIBUTE_ID,
	shouldReadFullTrackAttribute,
	TRACK_ATTRIBUTE_ID,
};
