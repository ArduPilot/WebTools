/*
    Decode device IDs, names are from devid.json

    devid.json is a copy of https://autotest.ardupilot.org/LogMessages/devid.json
    That is generated from the ArduPilot source by Tools/scripts/decode_devid.py, do not edit it by hand.
*/

// Wait for this before using decode_devid, without the file all names are "Unknown"
let devid_types
const devid_types_loaded = fetch("../Libraries/devid.json")
    .then((res) => res.json())
    .then((data) => { devid_types = data })
    .catch((error) => console.log(error))

const DEVICE_TYPE_COMPASS = 0
const DEVICE_TYPE_IMU = 1
const DEVICE_TYPE_BARO = 2
const DEVICE_TYPE_AIRSPEED = 3

function decode_devid(ID, type) {

const bus_type = ID & 0x07
const bus =     (ID>>3) & 0x1F
const address = (ID>>8) & 0xFF
const devtype = (ID>>16)

function get(types, value) {
    const entry = types?.find((item) => item.value == value)
    if (entry == null) {
        return "Unknown"
    }
    // Remove prefix, for example DEVTYPE_INS_ICM42688 to ICM42688
    return entry.name.replace(/^DEVTYPE_(INS_|BARO_|AIRSPEED_)?/, "")
}

var type_str
var name
switch (type) {
    case DEVICE_TYPE_COMPASS:
        type_str = "Compass"
        name = get(devid_types?.device_types.compass, devtype)
        break
    case DEVICE_TYPE_IMU:
        type_str = "IMU: "
        name = get(devid_types?.device_types.imu, devtype)
        break
    case DEVICE_TYPE_BARO:
        type_str = "Baro"
        name = get(devid_types?.device_types.baro, devtype)
        break
    case DEVICE_TYPE_AIRSPEED:
        type_str = "Airspeed"
        name = get(devid_types?.device_types.airspeed, devtype)
        break
    default:
        console.error("Unknown type");
        return
}

const bus_type_string = get(devid_types?.bus_types, bus_type)

if (bus_type == 3) {
    // dronecan devtype represents sensor_id
    return { type: type_str, bus_type: bus_type_string, bus_type_index: bus_type, bus: bus, address: address, sensor_id: devtype-1, name: name }
}

return { type: type_str, bus_type: bus_type_string, bus_type_index: bus_type, bus: bus, address: address, devtype: devtype, name: name }

}
