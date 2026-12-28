.trame_eval <- function(code, inputs) {
    if (inputs != "{}") {
        values <- jsonlite::fromJSON(inputs)
        list2env(values, envir = .GlobalEnv)
    }
    result <- withVisible(eval(parse(text = code), envir = .GlobalEnv))
    value <- if (result$visible) result$value else NULL
    encoded <- jsonlite::toJSON(
        value, auto_unbox = TRUE, dataframe = "rows", na = "null", null = "null", digits = NA
    )
    if (nchar(encoded, type = "bytes") > 2 * 1024 * 1024) {
        stop("Résultat trop volumineux. Limitez les lignes ou agrégez les données.")
    }
    IRdisplay::publish_mimebundle(list("application/vnd.trame.value" = as.character(encoded)))
    invisible(NULL)
}

# Une erreur R inclut parfois l'appel complet, y compris les entrées de la cellule.
.trame_run <- function(code, inputs) {
    tryCatch(.trame_eval(code, inputs), error = function(e) {
        stop(conditionMessage(e), call. = FALSE)
    })
}
