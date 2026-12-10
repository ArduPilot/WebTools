// Useful functions that are used by multiple tools

const US2S = 1 / 1000000

// Return log timestamps in seconds as a plain array, even for typed input.
function TimeUS_to_seconds(TimeUS) {
    return array_scale(TimeUS, US2S)
}

// Get firmware version and board details
function get_version_and_board(log) {

    let flight_controller
    let board_id
    let fw_string
    let fw_hash
    let os_string
    let build_type
    let filter_version

    const build_types = {
        ArduRover:      1,
        ArduCopter:     2,
        ArduPlane:      3,
        AntennaTracker: 4,
        ArduSub:        7,
        Blimp:         12,
    }
    const build_names = Object.fromEntries(
        Object.entries(build_types).map(([name, id]) => [id, name])
    )

    if ('VER' in log.messageTypes) {
        const VER = log.get("VER")

        // Assume version does not change, just use first msg
        fw_string = VER.FWS[0]
        if ("GH" in VER) {
            fw_hash = VER.GH[0].toString(16).padStart(8, '0')
        }
        if (("APJ" in VER) && (VER.APJ[0] != 0)) {
            board_id = VER.APJ[0]
        }
        if ("BU" in VER) {
            build_type = VER.BU[0]
        }
        if ("FV" in VER) {
            filter_version = VER.FV[0]
        }

        if ((build_names[build_type] != null) && !fw_string.startsWith(build_names[build_type])) {
            // If the log is from OEM-customized firmware with an
            // AP_CUSTOM_FIRMWARE_STRING, append the base firmware info.
            // This also means it will match how it appears in the MSGs,
            // so os_string and fight_controller will not be returned undefined.
            const { Maj = ['?'], Min = ['?'], Pat = ['?'] } = VER
            fw_string += ` [${build_names[build_type]} V${Maj[0]}.${Min[0]}.${Pat[0]}]`
        }
    }

    if ('MSG' in log.messageTypes) {
        const MSG = log.get("MSG")
        // Look for firmware string in MSGs, this marks the start of the log start msgs
        // The subsequent messages give more info, this is a bad way of doing it
        const len = MSG.Message.length
        for (let i = 0; i < len - 3; i++) {
            const msg = MSG.Message[i]
            if ((fw_string != null) && (fw_string != msg)) {
                continue
            }
            if (!MSG.Message[i+3].startsWith("Param space used:")) {
                // Check we have bracketed the messages we need
                continue
            }
            let types = []
            for (const type of Object.keys(build_types)) {
                types.push("(?:" + type + ")")
            }
            const regex = new RegExp("(" + types.join("|") + ").+\\((.+)\\)", 'g')
            const found = regex.exec(MSG.Message[i])
            if (found == null) {
                continue
            }
            if (fw_string == null) {
                fw_string = found[0]
            }
            if (build_type == null) {
                build_type = build_types[found[1]]
            }
            if (fw_hash == null) {
                fw_hash = found[2]
            }
            os_string = MSG.Message[i+1]
            flight_controller = MSG.Message[i+2]
            break
        }
    }

    return {
        flight_controller,
        board_id,
        fw_string,
        fw_hash,
        os_string,
        build_type,
        filter_version
    }
}

// Take all log and return array of available base message types (no instances)
function get_base_log_message_types(log) {
    let all_types = Object.keys(log.messageTypes)
    let base_types = []
    for (const type of all_types) {
        if (/.+\[.+\]/gm.test(type) ) {
            // Discard instance messages
            continue
        }
        base_types.push(type)
    }
    return base_types
}
