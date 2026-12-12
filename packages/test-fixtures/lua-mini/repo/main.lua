local json = require "app.json"
local util = require 'app.util'
local socket = require("socket")
local inspect = require [[pl.pretty]]
local str = require "string"
local missing = require "unknown_mod"
local dyn = require(name)

-- require "commented"
--[[
require "block_comment"
]]
--[=[ require "level_comment" ]=]
local s = "require 'in_string'"
local l = [==[ require 'in_long' ]==]

dofile("spec/helper.lua")
loadfile('scripts/none.lua')

return { json = json, util = util }
