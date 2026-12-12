package com.example.kmini.util

import java.util.Locale

fun greet(name: String): String = "hello " + name.uppercase(Locale.ROOT)

private fun hidden() = Unit
